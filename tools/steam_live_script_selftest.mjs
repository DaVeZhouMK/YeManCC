import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length >= 2 && args[0] === '--case-filter' && ['light-gamepad-lease','decky-connection','menu-game-return','failure-diagnostics','api-descriptors'].includes(args[1]) &&
  args.slice(2).length % 2 === 0 && args.slice(2).every((value, index) => index % 2 === 0 ? value === '--case-name' : value.length > 0)), 'unsupported steam live case filter or arguments');
const caseFilter = args[1] ?? null;
const selectedCaseNames = args.slice(3).filter((value, index) => index % 2 === 0);
assert.equal(new Set(selectedCaseNames).size, selectedCaseNames.length, 'duplicate steam live case name');
const sourceOverride = Boolean(process.env.YMCC_STEAM_LIVE_SOURCE);
assert(!sourceOverride || caseFilter === 'light-gamepad-lease', 'YMCC_STEAM_LIVE_SOURCE requires --case-filter light-gamepad-lease');
const sourcePath = process.env.YMCC_STEAM_LIVE_SOURCE || 'native/steam_live.js';
const sourceBytes = fs.readFileSync(sourcePath);
const source = sourceBytes.toString('utf8').replace(/\r\n/g,'\n');
function sleepOperationSource() {
  // Delimit on the owned sleep footer, not another task's changing menu syntax.
  const start=source.indexOf("    if (request.operation === 'sleep.inspect'");
  const footer="appBinding:ids.length?'operator-or-native-tracker-supplied-not-proven-by-js':'no-target-supplied'};\n    }";
  const end=source.indexOf(footer,start);
  assert(start>=0&&end>start&&source.lastIndexOf(footer)===end,'production sleep block boundary missing or ambiguous');
  return source.slice(start,end+footer.length);
}
const results = [];
function fixture(options = {}) {
  const stats = { edits: 0, saves: 0, overlayWrites: 0, loads: 0 };
  const account = options.account ?? 42, index = options.controllerIndex ?? 4, type = options.controllerNumericType ?? 2;
  const layoutPath = options.path ?? 'S:\\Steam\\42\\controller_neptune.vdf';
  const group = {mode:7,modeid:options.modeid ?? 22,mode_shift:false,settings:[{key:30,int_value:145},{key:99,int_value:77}]};
  const cfg = {controller_type:type,url:'autosave://'+layoutPath,sets:[{key:'Default',source_bindings:[{key:12,active_group:group}]}]};
  const s = {m_nEditNumber:0,m_nLastSavedEditNumber:0,IsUpdatingEditingConfiguration:false,PreviewedConfiguration:null,EditedConfiguration:cfg,
    EnsureEditingConfiguration(app,index) { stats.loads++;this.EditingConfigurationAppId=app;this.StableAppId=app;this.EditingConfigurationControllerIndex=index;this.m_updatingEditingConfigurationPromise=Promise.resolve(); },
    SetControllerSourceMode(app,msg) { stats.edits++; assert.equal(app,413080);assert.equal(msg.source_binding_key,12);assert.equal(msg.new_setting.key,30);assert.equal(msg.modeid,group.modeid);group.settings[0].int_value=options.clamp?10:msg.new_setting.int_value;this.m_nEditNumber++;if(options.concurrent)this.m_nEditNumber++;this.m_updatingEditingConfigurationPromise=options.timeout?new Promise(()=>{}):Promise.resolve(); },
    SaveEditingConfiguration(app,publish,callback) { stats.saves++;assert.equal(app,413080);assert.equal(publish,false);this.m_nLastSavedEditNumber=this.m_nEditNumber;this.EditingConfigurationAppId=-1;callback(); }
  };
  const settings = { clientSettings:{enable_overlay:false,overlay_fps_counter_corner:0,overlay_fps_counter_detail_level:1,overlay_fps_counter_scale_factor:1,overlay_fps_counter_saturation_factor:1,overlay_fps_counter_bgopacity:1},m_CMInterface:{steamid:{GetAccountID:()=>account}},GetClientSetting(key) {assert(key in this.clientSettings);return [this.clientSettings[key],async value=>{stats.overlayWrites++;this.clientSettings[key]=value;}];} };
  const window = {controllerConfiguratorStore:s,ControllerStore:{GetControllers:()=>('controllers' in options)?options.controllers:[{eControllerType:type,nControllerIndex:index}],GetControllerTypeString:value=>value===type?'controller_neptune':'controller_generic'},settingsStore:settings};
  const steamClient={Settings:{SetSetting(){}}};
  const fn=vm.runInNewContext(options.source ?? source,{window,get location(){return window.location;},SteamClient:steamClient,performance,setTimeout:(cb,n)=>setTimeout(cb,Math.min(n,20)),clearTimeout,console,...options.globals});
  const request = {operation:'mouse.set',controllerType:'controller_neptune',path:layoutPath,account,baseline:145,percent:137};
  return {fn,request,stats,s,cfg,group,window,settings,steamClient};
}
async function test(name,body) {
  if (selectedCaseNames.length && !selectedCaseNames.includes(name)) return;
  try { await body(); results.push(name); }
  catch (error) {
    if (caseFilter === 'light-gamepad-lease') console.error(JSON.stringify({caseFilter, passed:results.length, cases:results, failedCase:name, defaultGroupExecuted:false}));
    throw error;
  }
}
let directedEvidence;
if (caseFilter === 'api-descriptors') {
  const names = [
    'fixed namespaces and literal contracts never call discovered methods',
    'root namespace and method accessors remain uninspectable without getter calls',
    'function length getter is not evaluated or treated as native signature',
    'catalog output and actual visits are globally bounded',
    'only two prototype levels are inspected',
    'reflection exceptions and proxies stay explicit unknown',
    'fixed diagnostic request rejects extra fields and foreign account',
    'unsupported operation does not invoke discovered methods',
    'bounded API cursor continuation preserves consumed indices and shadowing',
    'API cursor rejects out of range and contract cursor without getter calls',
    'uninspectable API cursor remains unknown after reflection failure',
  ];
  if (selectedCaseNames.length) for (const name of selectedCaseNames) assert(names.includes(name), 'unknown API descriptor case name');
  const ops = ['diagnostics.apps.api.read','diagnostics.apps.contract.read'];
  const setup = (custom = {}) => {
    const f = fixture({globals:custom.globals ?? {}});let accountReads=0,methodCalls=0;
    f.settings.m_CMInterface.steamid.GetAccountID=()=>{accountReads++;return 42;};
    const method=function existingMethod(a,b,c){void a;void b;void c;methodCalls++;throw Error('discovered method must not run');};
    f.steamClient.Apps={LaunchNonSteamApp:method,RunGame:method,RaiseWindowForGame:method,RegisterForAppOverviewChanges:method};
    f.steamClient.User={RegisterExistingProcess:method};f.steamClient.GameSessions={RegisterForAppLifetimeNotifications:method};f.steamClient.ProcessMonitor={RegisterProcess:method};
    for(const name of ['SteamUIStore','FocusedAppWindowStore','ControllerStore'])Object.defineProperty(f.window,name,{configurable:true,get(){throw Error('out of scope store getter');}});
    return {...f,method,accountReads:()=>accountReads,methodCalls:()=>methodCalls};
  };
  await test(names[0],async()=>{for(const operation of ops){const f=setup(),r=await f.fn({operation,account:42});assert(r.ok&&!r.mutated);assert.deepEqual(Array.from(r.surfaces,x=>x.label),['SteamClient.Apps','SteamClient.User','SteamClient.GameSessions','SteamClient.ProcessMonitor']);assert.equal(r.namespaceCount,4);assert(r.methodsNotCalled&&r.discoveredMethodBodiesNotCalled);assert.equal(r.wholeRequestFunctionCallsZero,false);assert.equal(r.nativeSignaturesKnown,false);assert.equal(r.registrationAuthority,false);assert.equal(f.accountReads(),1);assert.equal(f.methodCalls(),0);if(operation===ops[1]){assert.equal(r.rows.length,5);assert(r.rows.every(x=>x.nativeSignature==='unknown'&&x.arity===3));assert.equal(r.surfaces[1].reason,'no-fixed-contract-methods');}assert(!f.window.__ymccSteamLiveBusy);assert.deepEqual(f.stats,{edits:0,saves:0,overlayWrites:0,loads:0});}});
  await test(names[1],async()=>{for(const operation of ops){let rootCalls=0;const rootObject={};Object.defineProperty(rootObject,'SteamClient',{get(){rootCalls++;throw Error('root getter');}});const f=setup({globals:{globalThis:rootObject}});const root=await f.fn({operation,account:42});assert(root.ok);assert.equal(root.rootStatus,'uninspectable');assert.equal(rootCalls,0);assert(root.surfaces.every(x=>x.status==='uninspectable'));
    const g=setup();let namespaceCalls=0,methodGetterCalls=0;Object.defineProperty(g.steamClient,'User',{get(){namespaceCalls++;throw Error('namespace getter');}});Object.defineProperty(g.steamClient.Apps,'RunGame',{get(){methodGetterCalls++;throw Error('method getter');}});const r=await g.fn({operation,account:42});assert(r.ok);assert.equal(namespaceCalls,0);assert.equal(methodGetterCalls,0);assert.equal(r.surfaces[1].status,'uninspectable');assert.equal(r.surfaces[1].reason,'accessor-not-invoked');const row=r.surfaces[0].rows.find(x=>x.name==='RunGame');assert(row);assert(row.descriptorKind==='accessor'||row.reason==='accessor-not-invoked');assert.equal(g.methodCalls(),0);}});
  await test(names[2],async()=>{for(const operation of ops){const f=setup();let lengthReads=0;Object.defineProperty(f.method,'length',{get(){lengthReads++;throw Error('length getter');}});const r=await f.fn({operation,account:42});assert(r.ok);const row=r.surfaces[0].rows.find(x=>x.name==='RunGame');assert.equal(row.arity,null);assert.equal(row.arityReason,'length-accessor-not-invoked');assert.equal(row.nativeSignature,'unknown');assert.equal(lengthReads,0);assert.equal(f.methodCalls(),0);}});
  await test(names[3],async()=>{
    const f=setup();for(const key of ['Apps','User','GameSessions','ProcessMonitor']){f.steamClient[key]={};for(let i=0;i<300;i++)Object.defineProperty(f.steamClient[key],'RegisterExisting'+i,{value:f.method,configurable:true});}
    const r=await f.fn({operation:ops[0],account:42});assert(r.ok&&r.truncated);assert.equal(r.matchedNames,64);assert(r.namesVisited<=256);assert.equal(r.maxNamespaceNamesVisited,64);assert.equal(r.maxNamespaceMatchedNames,16);assert.equal(r.catalogComplete,false);assert.equal(r.truncationScope,'budget-only-not-complete-api-inventory');
    assert.equal(r.surfaces.length,4);for(const surface of r.surfaces){assert.equal(surface.rows.length,16);assert(surface.namesVisited<=64);assert(surface.truncated&&surface.status==='partial');assert(surface.rows.every(x=>x.name.startsWith('RegisterExisting')));}assert.equal(r.ownNamesAllocationBounded,false);
    const g=setup();for(const key of ['Apps','User','GameSessions','ProcessMonitor']){g.steamClient[key]={};for(let i=0;i<300;i++)Object.defineProperty(g.steamClient[key],'unrelated'+i,{value:0});}
    const budget=await g.fn({operation:ops[0],account:42});assert.equal(budget.namesVisited,256);assert.equal(budget.matchedNames,0);assert(budget.truncated);assert(budget.surfaces.every(x=>x.namesVisited===64));assert.equal(f.methodCalls()+g.methodCalls(),0);
    const h=setup();h.steamClient.Apps={};for(let i=0;i<300;i++)Object.defineProperty(h.steamClient.Apps,'RegisterApp'+i,{value:h.method});const fair=await h.fn({operation:ops[0],account:42});assert.equal(fair.surfaces[0].rows.length,16);for(const key of ['SteamClient.User','SteamClient.GameSessions','SteamClient.ProcessMonitor'])assert(fair.surfaces.find(x=>x.label===key).rows.length>0,'Apps cannot starve '+key);assert.equal(h.methodCalls(),0);
  });
  await test(names[4],async()=>{const f=setup();let deepReads=0;const third={};Object.defineProperty(third,'RegisterTooDeep',{get(){deepReads++;throw Error('deep getter');}});const second=Object.create(third);second.RegisterParent=f.method;const first=Object.create(second);first.RegisterOwn=f.method;f.steamClient.Apps=first;const r=await f.fn({operation:ops[0],account:42});assert(r.ok);const rows=Array.from(r.surfaces[0].rows);assert(rows.some(x=>x.name==='RegisterOwn'&&x.depth===0));assert(rows.some(x=>x.name==='RegisterParent'&&x.depth===1));assert(!rows.some(x=>x.name==='RegisterTooDeep'));assert.equal(deepReads,0);assert.equal(f.methodCalls(),0);});
  await test(names[5],async()=>{const f=setup();let trapCalls=0;f.steamClient.Apps=new Proxy({}, {ownKeys(){trapCalls++;throw Error('private trap exception');}});const r=await f.fn({operation:ops[0],account:42});assert(r.ok&&r.proxyTrapEffectsUnknown);assert.equal(r.surfaces[0].status,'uninspectable');assert.equal(r.surfaces[0].reason,'own-names-threw');assert.equal(trapCalls,1);assert.equal(JSON.stringify(r).includes('private trap exception'),false);assert.equal(f.methodCalls(),0);
    const g=setup();g.steamClient.Apps=new Proxy({}, {getOwnPropertyDescriptor(){throw Error('descriptor denied');}});const contract=await g.fn({operation:ops[1],account:42});assert(contract.ok);assert(contract.surfaces[0].rows.every(x=>x.present===null&&x.reason==='descriptor-threw'));assert.equal(g.methodCalls(),0);});
  await test(names[6],async()=>{for(const operation of ops){for(const extra of [{pid:123},{script:'forbidden'},{names:['RunGame']},{namespace:'Apps'},{menuGame:{id:'bad'}}]){const f=setup(),r=await f.fn({operation,account:42,...extra});assert.equal(r.ok,false);assert.equal(r.reason,'invalid-apps-api-diagnostic-request');assert.equal(r.mutated,false);assert.equal(f.methodCalls(),0);}const f=setup(),bad=await f.fn({operation,account:43});assert.equal(bad.reason,'steam-account-changed');assert.equal(f.methodCalls(),0);assert(!f.window.__ymccSteamLiveBusy);}});
  await test('bounded API cursor continuation preserves consumed indices and shadowing',async()=>{
    const f=setup();f.steamClient.Apps={};for(let i=0;i<300;i++)Object.defineProperty(f.steamClient.Apps,'RegisterCursor'+i,{value:f.method});let cursor=24;const returned=[];
    for(let call=0;call<8;call++){const r=await f.fn({operation:ops[0],account:42,cursor});assert(r.ok&&r.hasMore);const apps=r.surfaces[0];assert.equal(apps.skippedNamePositions,cursor);assert.equal(apps.rows.length,16);assert.equal(apps.rows[0].name,'RegisterCursor'+cursor);assert.equal(apps.nextCursor,cursor+apps.namesVisited);assert.equal(apps.nextCursor,cursor+16);assert(apps.hasMore);assert.equal(r.skipCostProvenZero,false);assert.equal(r.crossPageAtomic,false);assert.equal(r.catalogComplete,false);assert(r.namesVisited<=256&&r.matchedNames<=64);assert(r.surfaces.every(x=>x.namesVisited<=64&&x.rows.length<=16));returned.push(...apps.rows.map(x=>x.name));cursor=apps.nextCursor;}
    assert.equal(cursor,152);assert.deepEqual(Array.from(returned),Array.from({length:128},(_,i)=>'RegisterCursor'+(i+24)));assert.equal(f.methodCalls(),0);
    const limit=await f.fn({operation:ops[0],account:42,cursor:255});assert(limit.ok);assert.equal(limit.surfaces[0].namesVisited,1);assert.equal(limit.surfaces[0].nextCursor,256);assert.equal(limit.surfaces[0].sequenceLimitReached,true);assert.equal(limit.surfaces[0].rows[0].name,'RegisterCursor255');
    const g=setup(),prototype={RegisterShadow:g.method,RegisterParent:g.method},object=Object.create(prototype);Object.defineProperty(object,'RegisterShadow',{value:0});for(let i=0;i<63;i++)Object.defineProperty(object,'unrelated'+i,{value:0});g.steamClient.Apps=object;const shadow=await g.fn({operation:ops[0],account:42,cursor:64});assert(shadow.ok);assert.equal(shadow.surfaces[0].skippedNamePositions,64);assert.equal(shadow.surfaces[0].nextCursor,66);assert(shadow.surfaces[0].rows.some(x=>x.name==='RegisterParent'&&x.depth===1));assert(!shadow.surfaces[0].rows.some(x=>x.name==='RegisterShadow'));assert.equal(g.methodCalls(),0);
    const h=setup(),implicit=await h.fn({operation:ops[0],account:42}),explicit=await h.fn({operation:ops[0],account:42,cursor:0});assert.deepEqual(implicit.surfaces,explicit.surfaces);assert.equal(implicit.cursor,0);assert.equal(explicit.cursor,0);
  });
  await test('API cursor rejects out of range and contract cursor without getter calls',async()=>{
    for(const cursor of [-1,256,1.5,'24',null,true]){const f=setup();let calls=0;Object.defineProperty(f.steamClient,'Apps',{get(){calls++;throw Error('cursor getter');}});const r=await f.fn({operation:ops[0],account:42,cursor});assert.equal(r.ok,false);assert.equal(r.reason,'invalid-apps-api-diagnostic-cursor');assert.equal(calls,0);assert.equal(f.methodCalls(),0);assert(!f.window.__ymccSteamLiveBusy);}
    for(const cursor of [0,24,255]){const f=setup(),r=await f.fn({operation:ops[1],account:42,cursor});assert.equal(r.ok,false);assert.equal(r.reason,'invalid-apps-api-diagnostic-request');assert.equal(f.methodCalls(),0);}
    for(const extra of [{script:'forbidden'},{pid:123},{names:['RegisterCursor']},{namespace:'Apps'},{page:1}]){const f=setup(),r=await f.fn({operation:ops[0],account:42,cursor:24,...extra});assert.equal(r.ok,false);assert.equal(r.reason,'invalid-apps-api-diagnostic-request');assert.equal(f.methodCalls(),0);}
    const unknown=setup();Object.defineProperty(unknown.steamClient,'Apps',{get(){throw Error('unreadable root');}});const r=await unknown.fn({operation:ops[0],account:42,cursor:24});assert(r.ok);assert.equal(r.surfaces[0].nextCursor,null);assert.equal(r.surfaces[0].hasMore,null);
  });
  await test('uninspectable API cursor remains unknown after reflection failure',async()=>{
    for(const mode of ['own-names','prototype','descriptor','descriptor-then-budget']){const f=setup();const target={RegisterKnown:f.method};if(mode==='descriptor-then-budget')for(let i=0;i<40;i++)target['RegisterLater'+i]=f.method;let traps=0;f.steamClient.Apps=new Proxy(target,{
      ownKeys(object){if(mode==='own-names'){traps++;throw Error('private own-names failure');}return Reflect.ownKeys(object);},
      getPrototypeOf(object){if(mode==='prototype'){traps++;throw Error('private prototype failure');}return Reflect.getPrototypeOf(object);},
      getOwnPropertyDescriptor(object,key){if((mode==='descriptor'||mode==='descriptor-then-budget')&&key==='RegisterKnown'){traps++;throw Error('private descriptor failure');}return Reflect.getOwnPropertyDescriptor(object,key);}
    });const r=await f.fn({operation:ops[0],account:42,cursor:0});assert(r.ok);const apps=r.surfaces[0];assert(traps>0);assert(apps.status==='uninspectable'||apps.status==='partial');assert.equal(apps.nextCursor,null);assert.equal(apps.hasMore,null);assert.equal(apps.sequenceLimitReached,false);assert.equal(f.methodCalls(),0);assert.equal(JSON.stringify(r).includes('private own-names failure'),false);if(mode==='prototype')assert.equal(apps.rows.length,1,'observed prefix remains diagnostic only');}
  });
  await test(names[7],async()=>{const f=setup(),r=await f.fn({operation:'diagnostics.apps.not-supported',account:42});assert.equal(r.ok,false);assert.equal(f.methodCalls(),0);assert.equal(r.mutated,false);assert(!f.window.__ymccSteamLiveBusy);});
  directedEvidence={caseFilter,defaultGroupExecuted:false,productionExecution:'complete private production JS on mocked namespace objects',sourcePath,sourceSha256:createHash('sha256').update(sourceBytes).digest('hex'),actualSteamObjects:false,discoveredMethodsCalled:0,normalRegistrationAuthority:false,wholeRequestFunctionCallsZero:false};
} else if (caseFilter === 'failure-diagnostics') {
  const header = fs.readFileSync('native/steam_live_script.h','utf8');
  const scripts = { source };
  for (const [name, declaration, next] of [
    ['embedded-full','kScript','kUiModeScript'],['embedded-mode','kUiModeScript','kLightGamepadScript'],['embedded-light','kLightGamepadScript',null]]) {
    const start=header.indexOf('inline constexpr const char '+declaration), end=next?header.indexOf('inline constexpr const char '+next):header.length;
    assert(start>=0&&end>start);scripts[name]=[...header.slice(start,end).matchAll(/R"YMSTEAM\(([\s\S]*?)\)YMSTEAM"/g)].map(x=>x[1]).join('');assert(scripts[name]);
  }
  await test('failure diagnostic full embed matches actual source',async()=>assert.equal(scripts['embedded-full'],source.trimEnd()));
  for(const [kind,script] of Object.entries(scripts)) {
    await test(kind+': caught exception keeps original failure and bounded class',async()=>{
      const f=fixture({source:script});const error=new TypeError('private-url-token-path-must-not-be-read');let messageReads=0;
      Object.defineProperty(error,'message',{get(){++messageReads;throw Error('message must not be inspected');}});
      Object.defineProperty(f.request,'nativeFocusFeedbackRead',{get(){throw error;}});
      const result=await f.fn(f.request);assert.equal(result.reason,'live-api-error');assert.equal(result.ok,false);assert.equal(result.mutated,false);assert.equal(messageReads,0);
      assert.equal(result.steamFailure.domain,'javascript');assert.equal(result.steamFailure.exceptionClass,'TypeError');assert.equal(result.steamFailure.exceptionClassKnown,true);assert.equal(result.steamFailure.codeKnown,false);assert(!Object.hasOwn(result.steamFailure,'code'));
      assert.deepEqual(JSON.parse(JSON.stringify(f.stats)),{edits:0,saves:0,overlayWrites:0,loads:0});assert.equal(f.window.__ymccSteamLiveBusy,undefined);
      assert(!JSON.stringify(result).includes('private-url-token-path'));assert(JSON.stringify(result.steamFailure).length<256);
    });
    await test(kind+': hostile diagnostic getter preserves original refusal',async()=>{
      const f=fixture({source:script});const error={reason:'live-account-changed'};Object.defineProperty(error,'name',{get(){throw Error('diagnostic getter failed');}});
      Object.defineProperty(f.request,'nativeFocusFeedbackRead',{get(){throw error;}});
      const result=await f.fn(f.request);assert.equal(result.reason,'live-account-changed');assert.equal(result.ok,false);assert.equal(result.mutated,false);assert(!Object.hasOwn(result,'steamFailure'));assert.equal(f.window.__ymccSteamLiveBusy,undefined);
    });
    await test(kind+': unknown exception name is omitted without copying content',async()=>{
      const f=fixture({source:script});const error={name:'https://private.invalid/token/'+ 'x'.repeat(200000),reason:'live-timeout'};
      Object.defineProperty(f.request,'nativeFocusFeedbackRead',{get(){throw error;}});
      const result=await f.fn(f.request);assert.equal(result.reason,'live-timeout');assert.equal(result.mutated,false);assert.equal(result.steamFailure.exceptionClassKnown,false);assert(!Object.hasOwn(result.steamFailure,'exceptionClass'));assert(!JSON.stringify(result).includes('private.invalid'));assert.equal(f.window.__ymccSteamLiveBusy,undefined);
    });
  }
} else if (caseFilter === "menu-game-return") {
  const begin=source.indexOf("    const returnMenuGameToRunning ="),end=source.indexOf("    const syncMenuGameState =",begin);
  assert(begin>=0&&end>begin,"production return helper missing");
  const body=source.slice(begin,end),facts=[];
  function routeFixture(options={}) {
    const id=3301072349,previousId=2555806947,logical="14177997780718452736",calls=[];
    const previous={appid:previousId,local_per_client_data:{display_status:options.previousRunning?4:11}};
    const apps=new Map(options.missingPrevious?[]:[[previousId,previous]]);
    const w={LocationPathName:options.route??"/library/app/2555806947",MainRunningApp:{gameid:logical},
      MenuStore:{GetOpenSideMenu:()=>options.menu??0},CompositionStateStore:{GetCompositionState:()=>3,GetOverridingComposition:()=>options.override??null},
      GetShowingGlobalModal:()=>options.modal??false,m_VirtualKeyboardManager:{IsShowingVirtualKeyboard:{Value:options.keyboard??false}},
      HeaderStore:{GetForceHeaderAfterResume:()=>options.header??false},BCanNavigate:()=>true,
      NavigateToRunningApp(replace){calls.push({replace});if(options.throwNavigation)throw Error("native navigation failed");if(!options.unchangedRoute)this.LocationPathName="/apprunning";return options.asyncNavigation?Promise.resolve():undefined;}};
    const ui={m_runningAppIDs:options.twoGames?[id,previousId]:[id]};
    const window={SteamUIStore:ui,appStore:{m_mapApps:apps}};
    const receiver={window:w,game:{appid:id,logical,registered:options.exact?logical:"2054970",current:()=>!options.retired}};
    const consumer=vm.runInNewContext("(()=>{let stage=\"before\",mutated=false;const fail=reason=>{throw Error(reason)};"+body+";return {run:returnMenuGameToRunning,state:()=>({stage,mutated})}})()",{window});
    return {w,calls,receiver,consumer,run(){const target={};consumer.run(receiver,target);return target;}};
  }
  await test("single proven game returns exited library route once",async()=>{const f=routeFixture(),r=f.run();assert.equal(f.calls.length,1);assert.equal(f.calls[0].replace,true);assert.equal(f.w.LocationPathName,"/apprunning");assert.equal(r.navigation.status,"original-running-route-restored");assert(f.consumer.state().mutated);facts.push({name:"single",navigationCalls:f.calls.length});});
  for(const [name,options] of Object.entries({exact:{exact:true},twoGames:{twoGames:true},missingPrevious:{missingPrevious:true},previousRunning:{previousRunning:true},menuOpen:{menu:2},modal:{modal:true},keyboard:{keyboard:true},header:{header:true},override:{override:0},alreadyRunning:{route:"/apprunning"},settings:{route:"/settings"}}))
    await test("return guard preserves "+name,async()=>{const f=routeFixture(options),r=f.run();assert.equal(f.calls.length,0);assert.equal(r.navigation,undefined);assert.equal(f.consumer.state().mutated,false);});
  await test("retired proven receiver refuses before navigation",async()=>{const f=routeFixture({retired:true});assert.throws(()=>f.run(),/window-changed/);assert.equal(f.calls.length,0);});
  for(const [name,options] of Object.entries({throw:{throwNavigation:true},async:{asyncNavigation:true},unconfirmed:{unchangedRoute:true}}))
    await test("uncertain navigation "+name+" remains mutated without replay",async()=>{const f=routeFixture(options);assert.throws(()=>f.run());assert.equal(f.calls.length,1);assert.equal(f.consumer.state().mutated,true);});
  await test("return helper is wired only after inspect exits and before original button",async()=>{
    const begin=source.indexOf("    if (['menu.button', 'menu.toggle', 'menu.inspect'].includes(request.operation))");
    const end=source.indexOf("    if (request.operation === 'settings.get'",begin);
    assert(begin>=0&&end>begin);
    const branch=source.slice(begin,end);
    const inspect=branch.indexOf("if (request.operation === 'menu.inspect')");
    const call=branch.indexOf("returnMenuGameToRunning(receiver,menuTarget)");
    const button=branch.indexOf("const dispatched=heldRoute?Reflect.apply(button,w,[]):w[handler]()");
    assert(branch.includes("const homeEdge=request.homeOverlayEdge!==undefined;"));
    assert(branch.includes("if(homeEdge&&(request.operation!=='menu.button'||request.menu!=='main'||!request.menuGame||route!==undefined))"));
    assert(branch.includes("const heldRoute=strictGame||strictMain||homeEdge;"));
    assert(inspect>=0&&call>inspect&&button>call);
    assert(branch.slice(call-100,call).includes("request.operation==='menu.button'&&request.menu==='quick-access'"));
    assert.equal(source.split("returnMenuGameToRunning(receiver,menuTarget)").length,2);
  });
  directedEvidence={caseFilter,defaultGroupExecuted:false,productionExecution:"exact production return helper; surrounding call site checked",sourcePath,sourceSha256:createHash("sha256").update(sourceBytes).digest("hex"),facts,navigationTerminal:"inert",realSteamMutated:false,wholeNativeOrVisualAcceptance:false};
} else if (caseFilter === 'light-gamepad-lease') {
  const started = performance.now(), owner = 'a'.repeat(32), otherOwner = 'b'.repeat(32);
  const spPath = process.env.YMCC_STEAM_SP_JS;
  assert(spPath, 'light-gamepad-lease requires YMCC_STEAM_SP_JS pointing to a local Valve steamui/sp.js');
  const spBytes = fs.readFileSync(spPath), sp = spBytes.toString('utf8');
  const extract = (name, next, text = sp) => {
    const matches = [...text.matchAll(new RegExp(`\\b${name}\\([^)]*\\)\\{[\\s\\S]*?\\}(?=${next}\\()`, 'g'))];
    assert.equal(matches.length, 1, `ambiguous or unavailable Valve ${name}`);
    return matches[0][0];
  };
  const setterSource = extract('SetCatchAllGamepadInput', 'TakeFocusChangingIFrame');
  const actionSource = extract('OnButtonActionInternal', 'OnButtonDown');
  const managerActionOffset = sp.indexOf(actionSource);
  const managerActionTail = sp.slice(managerActionOffset, sp.indexOf('OnNavigationTypeChange(', managerActionOffset));
  const downSource = extract('OnButtonDown', 'OnButtonUp', managerActionTail), upSource = extract('OnButtonUp', 'BatchedUpdate', managerActionTail);
  const registerSource = extract('RegisterInputSource', 'UpdateSourceToGamepad');
  const sourceTypeMethod = extract('GetSourceType', 'SetControllerActive');
  const nativeInputMatches = [...sp.matchAll(/\bHandleControllerInputMessages\([^)]*\)\{/g)];
  assert.equal(nativeInputMatches.length, 1, 'Valve native controller input method unavailable or ambiguous');
  const nativeInputStart = nativeInputMatches[0].index;
  let nativeInputEnd = nativeInputStart + nativeInputMatches[0][0].length, nativeInputDepth = 1;
  while (nativeInputDepth && nativeInputEnd < sp.length) {
    const character = sp[nativeInputEnd++];
    assert(!['"', "'", '`'].includes(character), 'Valve native input method requires a reviewed string boundary');
    if (character === '{') nativeInputDepth++;
    if (character === '}') nativeInputDepth--;
  }
  assert.equal(nativeInputDepth, 0, 'Valve native input method boundary unavailable');
  const nativeInputMethod = sp.slice(nativeInputStart, nativeInputEnd);
  assert.match(registerSource, /\.GetSourceType\(\)==\w+\.Vz\.GAMEPAD/);
  assert.match(nativeInputMethod, /activeButtons\[\w+\]=!1,this\.OnButtonUp\(/);
  const keyboardEnumOffset = sp.indexOf('.KEYBOARD_SIMULATOR=');
  assert(keyboardEnumOffset >= 0, 'Valve navigation source enum boundary unavailable');
  const sourceEnum = sp.slice(sp.lastIndexOf('UNKNOWN=', keyboardEnumOffset), keyboardEnumOffset + 300);
  const gamepadTypeMatch = sourceEnum.match(/\b\w+\[\w+\.GAMEPAD=(\d+)\]="GAMEPAD"/);
  const keyboardTypeMatch = sourceEnum.match(/\b\w+\[\w+\.KEYBOARD_SIMULATOR=(\d+)\]="KEYBOARD_SIMULATOR"/);
  assert(gamepadTypeMatch && keyboardTypeMatch, 'Valve navigation source enum unavailable');
  const gamepadType = Number(gamepadTypeMatch[1]), keyboardType = Number(keyboardTypeMatch[1]);
  const buttons = Object.fromEntries(['OK', 'CANCEL', 'DIR_UP', 'DIR_DOWN', 'DIR_LEFT', 'DIR_RIGHT'].map(name => {
    const match = sp.match(new RegExp(`\\w+\\[\\w+\\.${name}=(\\d+)\\]="${name}"`));
    assert(match, `Valve button ${name} unavailable`);
    return [name, Number(match[1])];
  }));
  const receipts = {}, negativeControls = [], stormFacts = [];
  let buttonBalance;
  function leaseFixture(code = source) {
    const timers = new Map(), scheduled = [], events = [], listeners = new Set();
    const clock = { wall: 1800000000000, mono: 100, next: 1, timerFailure: false, cancelFailure: false };
    const globals = {
      Date: class extends Date { static now() { return clock.wall; } },
      performance: { now: () => clock.mono },
      setTimeout(callback, delay) {
        if (clock.timerFailure === 'throw') throw Error('timer-port-failed');
        if (clock.timerFailure === 'undefined') return undefined;
        assert(Number.isFinite(delay) && delay > 0 && delay <= 3000);
        const timer = { id: clock.next++, callback, due: clock.mono + delay, delay };
        timers.set(timer.id, timer); scheduled.push(timer);
        assert(timers.size <= 1, 'lease accumulated timers');
        return timer.id;
      },
      clearTimeout(id) { if (clock.cancelFailure) throw Error('cancel-port-failed'); timers.delete(id); }
    };
    const f = fixture({ source: code, globals });
    f.window.document = { defaultView: f.window };
    f.window.addEventListener = function(type, callback) {
      assert.equal(this, f.window); assert.equal(type, 'pagehide'); listeners.add(callback);
      if (clock.listenerFailure) throw Error('listener-port-failed');
    };
    f.window.removeEventListener = function(type, callback) {
      assert.equal(this, f.window); assert.equal(type, 'pagehide'); listeners.delete(callback);
    };
    const binding = (text, pattern) => { const match = text.match(pattern); assert(match, 'Valve input binding unavailable'); return match[1]; };
    const methods = vm.runInNewContext(`({${setterSource},${actionSource},${downSource},${upSource}})`, Object.fromEntries([
      [binding(actionSource, /\b(\w+)\("Ignoring button press/), () => {}],
      [binding(actionSource, /\b(\w+)\(!!\w+==!!\w+/), assert],
      [binding(actionSource, /\$\{(\w+)\.pR\[/), { pR: Object.fromEntries(Object.entries(buttons).map(([name, value]) => [value, name])) }],
      [binding(actionSource, /\(0,(\w+)\.AE\)/), { AE: (target, type, detail) => events.push({ target, type, ...detail }) }]
    ]));
    const foreign = () => false;
    const sourceMethods = vm.runInNewContext(`({${sourceTypeMethod},${nativeInputMethod}})`, Object.fromEntries([
      [binding(nativeInputMethod, /const \w+=(\w+)\[/), Object.fromEntries(Object.values(buttons).map(button => [button, button]))],
      [binding(nativeInputMethod, /(\w+)\.pR\./), {pR:buttons}],
      [binding(nativeInputMethod, /==(\w+)\.Hh\./), {Hh:{}}]
    ]));
    const gamepadSource = { ...sourceMethods, m_eNavigationSourceType:gamepadType, m_rgControllers: new Map([[1, { activeButtons: {} }]]) };
    const keyboardSource = { GetSourceType:sourceMethods.GetSourceType, m_eNavigationSourceType:keyboardType };
    const managerMethods = Object.create(null);
    for (const name of ['SetCatchAllGamepadInput', 'OnButtonActionInternal', 'OnButtonDown', 'OnButtonUp'])
      Object.defineProperty(managerMethods, name, { value: methods[name], writable: true, configurable: true, enumerable: false });
    const manager = Object.create(managerMethods);
    Object.assign(manager, { m_rgGamepadInputSources: [gamepadSource, keyboardSource], m_rgCatchAllGamepadInput: [foreign],
      GetEventTarget: () => [{ className: 'fixture-target' }, { BIsGamepadInputSuppressed: () => false }],
      ChangeNavigationSource() {}, BatchedUpdate: callback => callback() });
    f.window.SteamUIStore = { m_GamepadNavigationManager: manager };
    Object.defineProperty(f.window.SteamUIStore, 'NavigationManager', { get() { throw Error('lazy NavigationManager getter used'); } });
    const request = (serial, enabled = true, extra = {}) => ({ operation: 'input.gamepadLease', account: 42, owner, serial, enabled, expiresAt: clock.wall + 3000, ...extra });
    const send = (serial, enabled = true, extra = {}) => f.fn(request(serial, enabled, extra));
    const advance = (milliseconds, fire = true) => {
      clock.mono += milliseconds; clock.wall += milliseconds;
      if (fire) for (const timer of [...timers.values()]) if (timer.due <= clock.mono && timers.delete(timer.id)) timer.callback();
    };
    gamepadSource.GetController = controller => {
      if (!gamepadSource.m_rgControllers.has(controller)) gamepadSource.m_rgControllers.set(controller, {activeButtons:{}});
      return gamepadSource.m_rgControllers.get(controller);
    };
    gamepadSource.OnButtonDown = (button, controller) => manager.OnButtonDown(button, gamepadSource.GetSourceType(), controller, false);
    gamepadSource.OnButtonUp = (button, controller) => manager.OnButtonUp(button, gamepadSource.GetSourceType(), controller);
    const dispatch = (down, button, source = gamepadType, controller = 1, repeat = false, target = manager) => {
      if (source === gamepadType) gamepadSource.GetController(controller).activeButtons[button] = down;
      target.OnButtonActionInternal(down, button, source, controller, repeat, undefined, undefined, false, undefined, undefined);
    };
    const probe = (target = manager, source = gamepadType) => {
      for (const button of Object.values(buttons)) for (const [down, repeat] of [[true, false], [true, true], [false, false]])
        dispatch(down, button, source, 1, repeat, target);
    };
    const assertSuppressed = () => {
      const before = events.length; probe();
      assert.equal(events.length, before, 'actual Valve consumer leaked navigation events');
    };
    const assertReleased = () => {
      const before = events.length; probe(); assert.equal(events.length - before, Object.keys(buttons).length * 3);
      assert.deepEqual(manager.m_rgCatchAllGamepadInput, [foreign]); assert.equal(timers.size, 0); assert.equal(listeners.size, 0);
      assert.equal(f.stats.edits + f.stats.saves + f.stats.overlayWrites + f.stats.loads, 0);
    };
    return { ...f, clock, timers, scheduled, events, listeners, manager, foreign, gamepadSource, keyboardSource, gamepadType, keyboardType, request, send, advance, dispatch, probe, assertSuppressed, assertReleased };
  }
  const receipt = result => {
    assert.equal(result.scope, 'steam-gamepad-navigation');
    assert.equal(typeof result.ok, 'boolean'); assert.equal(typeof result.mutated, 'boolean');
    assert.equal(typeof result.stage, 'string'); assert.equal(typeof result.enabled, 'boolean');
    assert.equal(typeof result.releasing, 'boolean');
    assert(Number.isSafeInteger(result.pendingReleaseCount) && result.pendingReleaseCount >= 0);
    assert(Number.isSafeInteger(result.serial) && result.serial >= 0);
    assert(Number.isFinite(result.remainingMs) && result.remainingMs >= 0 && result.remainingMs <= 3000);
    assert.equal(result.enabled || result.releasing, result.remainingMs > 0);
    assert(!(result.enabled && result.releasing));
    return result;
  };
  await test('light-gamepad-lease: actual Valve button down/up/repeat and four directions are intercepted', async () => {
    const f = leaseFixture(); f.probe(); assert.equal(f.events.length, 18);
    const result = receipt(await f.send(1)); assert(result.ok && result.mutated && result.enabled); assert.equal(result.remainingMs, 3000);
    receipts.acquire = result; f.assertSuppressed(); assert.equal(f.manager.m_rgCatchAllGamepadInput.length, 2);
    assert.equal(f.timers.size, 1); assert.equal(f.listeners.size, 1); f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: exact release and duplicate release retain tombstone and foreign catchall', async () => {
    const f = leaseFixture(); await f.send(1); const old = f.window.__ymccLightGamepadLease;
    const result = receipt(await f.send(2, false)); assert(result.ok && result.mutated && !result.enabled); receipts.release = result;
    f.assertReleased(); const duplicate = receipt(await f.send(2, false)); assert(duplicate.ok && !duplicate.mutated);
    assert.equal(f.window.__ymccLightGamepadLease.serial, 2); assert.equal(f.window.__ymccLightGamepadLease.owner, owner);
    assert.equal(old.callback(), false); f.assertReleased();
  });
  await test('light-gamepad-lease: one-shot crash timeout expires without any later input or polling', async () => {
    const f = leaseFixture(); await f.send(1); f.advance(2999); f.assertSuppressed(); f.advance(1);
    assert.equal(f.window.__ymccLightGamepadLease.enabled, false); assert.equal(f.scheduled.length, 1); f.assertReleased();
    const result = receipt(await f.send(1)); assert(!result.ok); assert.equal(f.window.__ymccLightGamepadLease.serial, 1);
  });
  await test('light-gamepad-lease: expired callback fails open before delayed timeout and cleans only itself', async () => {
    const f = leaseFixture(); await f.send(1); f.advance(3001, false); f.assertReleased();
    assert.equal(f.window.__ymccLightGamepadLease.owner, owner); assert.equal(f.window.__ymccLightGamepadLease.serial, 1);
  });
  await test('light-gamepad-lease: delayed request keeps native remaining TTL and wall rollback cannot extend it', async () => {
    const f = leaseFixture(), request = f.request(1); f.advance(1200); const result = receipt(await f.fn(request));
    assert(result.ok); assert.equal(result.remainingMs, 1800); assert.equal(f.scheduled[0].delay, 1800);
    f.clock.wall -= 100000; f.advance(1800); f.assertReleased();
  });
  await test('light-gamepad-lease: wall-clock forward jump expires at the consumer even before monotonic deadline', async () => {
    const f = leaseFixture(); await f.send(1); f.clock.wall += 3001; f.assertReleased();
  });
  await test('light-gamepad-lease: wake gap rejects delayed requests and preserves successor input balance', async () => {
    const f = leaseFixture();
    assert(receipt(await f.send(1)).enabled);
    f.dispatch(true, buttons.OK);
    const delayedOn = f.request(2), delayedOff = f.request(3, false), oldTimer = f.scheduled[0];
    f.clock.wall += 3001;
    for (const request of [delayedOff, delayedOn]) {
      const rejected = await f.fn(request);
      assert.equal(rejected.reason, 'gamepad-lease-expired-or-too-long');
      assert(!rejected.ok && !rejected.mutated);
    }
    f.dispatch(false, buttons.OK);
    f.dispatch(true, buttons.CANCEL);
    assert.equal(f.events.length, 2);
    assert(receipt(await f.send(4)).enabled);
    const current = f.window.__ymccLightGamepadLease;
    oldTimer.callback();
    assert.equal(f.window.__ymccLightGamepadLease, current);
    assert.equal(f.timers.size, 1);
    f.dispatch(false, buttons.CANCEL);
    assert.equal(f.events.length, 3);
    f.assertSuppressed();
    assert(receipt(await f.send(5, false)).ok);
    f.assertReleased();
  });
  await test('light-gamepad-lease: duplicate ON cannot extend TTL or allocate a timer', async () => {
    const f = leaseFixture(), request = f.request(1); await f.fn(request); f.advance(750);
    const result = receipt(await f.fn(request)); assert(result.ok && !result.mutated); assert.equal(result.remainingMs, 2250);
    assert.equal(f.scheduled.length, 1); assert(!(await f.send(1)).ok); f.advance(2250); f.assertReleased();
  });
  await test('light-gamepad-lease: serial renewal cancels old timer and old callbacks cannot revoke a new lease', async () => {
    const f = leaseFixture(); await f.send(1); const old = f.window.__ymccLightGamepadLease, oldTimer = f.scheduled[0]; f.advance(750);
    const result = receipt(await f.send(2)); assert(result.ok && result.enabled); receipts.renew = result;
    assert.equal(f.timers.size, 1); assert.equal(f.manager.m_rgCatchAllGamepadInput.length, 2); assert.equal(f.listeners.size, 1);
    oldTimer.callback(); old.pagehide(); assert.equal(old.callback(), false); f.assertSuppressed();
    for (const enabled of [true, false]) assert(!(await f.send(1, enabled)).ok);
    await f.send(3, false); assert(!(await f.send(2)).ok); assert(!(await f.send(3)).ok);
    assert((await f.send(4)).ok); f.assertSuppressed(); f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: cancellation before ON records tombstone and repeated cancellation is idempotent', async () => {
    const f = leaseFixture(); assert((await f.send(5, false)).ok); assert(!(await f.send(4)).ok); assert(!(await f.send(5)).ok);
    const result = receipt(await f.send(5, false)); assert(result.ok && !result.mutated); f.assertReleased();
    assert((await f.send(6)).ok); f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: release without a manager never evaluates a lazy navigation getter', async () => {
    const f = leaseFixture(); delete f.window.SteamUIStore.m_GamepadNavigationManager;
    const result = receipt(await f.send(1, false)); assert(result.ok && !result.enabled); f.assertReleased();
  });
  await test('light-gamepad-lease: a foreign catchall installed later survives owned timeout cleanup', async () => {
    const f = leaseFixture(); await f.send(1); const foreign = () => false;
    const handle = f.manager.SetCatchAllGamepadInput(foreign); f.advance(3000);
    assert.deepEqual(f.manager.m_rgCatchAllGamepadInput, [f.foreign, foreign]); handle.Unregister(); f.assertReleased();
  });
  await test('light-gamepad-lease: foreign owner is rejected while live and can acquire after expiry with its own serial', async () => {
    const f = leaseFixture(); await f.send(20);
    for (const enabled of [true, false]) assert(!(await f.send(1, enabled, { owner: otherOwner })).ok);
    f.assertSuppressed(); f.advance(3000); assert((await f.send(1, true, { owner: otherOwner })).ok);
    const current = f.window.__ymccLightGamepadLease;
    assert(!(await f.send(100, false)).ok); assert.equal(f.window.__ymccLightGamepadLease, current);
    f.assertSuppressed(); f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: expired release never advances tombstone or clears a newer owner', async () => {
    const f = leaseFixture(); await f.send(1); const expired = f.request(999, false); f.advance(3000);
    const before = f.window.__ymccLightGamepadLease;
    assert(!(await f.fn(expired)).ok); assert.equal(f.window.__ymccLightGamepadLease, before); assert.equal(before.serial, 1);
    assert((await f.send(1, true, { owner: otherOwner })).ok); const current = f.window.__ymccLightGamepadLease;
    assert(!(await f.fn(expired)).ok); assert.equal(f.window.__ymccLightGamepadLease, current); assert.equal(current.serial, 1);
    assert(!(await f.send(500, false, { owner: otherOwner, expiresAt: f.clock.wall })).ok);
    f.assertSuppressed(); f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: malformed fields and TTL bounds preserve the live owner and serial', async () => {
    const f = leaseFixture(); await f.send(1); const current = f.window.__ymccLightGamepadLease;
    for (const extra of [{owner:'A'.repeat(32)}, {owner:'a'.repeat(31)}, {owner:null}, {serial:0}, {serial:-1}, {serial:1.5},
      {serial:Number.MAX_SAFE_INTEGER+1}, {serial:'2'}, {enabled:1}, {enabled:'false'}, {expiresAt:NaN}, {expiresAt:'1800000003000'},
      {expiresAt:f.clock.wall-1}, {expiresAt:f.clock.wall}, {expiresAt:f.clock.wall+3001}, {expiresAt:f.clock.wall+1.5}]) {
      const result = receipt(await f.send(2, true, extra)); assert(!result.ok && !result.mutated);
      assert.equal(f.window.__ymccLightGamepadLease, current); assert.equal(current.serial, 1);
    }
    f.assertSuppressed(); f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: original account gate rejects without replacing the lease', async () => {
    const f = leaseFixture(); const denied = receipt(await f.send(1, true, {account:99})); assert(!denied.ok && !denied.mutated);
    assert.equal(f.window.__ymccLightGamepadLease, undefined); await f.send(1); const current = f.window.__ymccLightGamepadLease;
    assert(!(await f.send(2, false, {account:99})).ok); assert.equal(f.window.__ymccLightGamepadLease, current);
    f.assertSuppressed(); f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: another operation busy allows lease renewal and release without clearing its owner', async () => {
    const f = leaseFixture(); await f.send(1); f.window.__ymccSteamLiveBusy = 'parallel-settings-owner'; f.advance(750);
    const renew = receipt(await f.send(2)); assert(renew.ok && renew.enabled && renew.remainingMs === 3000);
    assert.equal(f.window.__ymccSteamLiveBusy, 'parallel-settings-owner'); f.assertSuppressed();
    const ordinary = await f.fn({operation:'overlay.set',account:42,value:1});
    assert(!ordinary.ok && !ordinary.mutated && ordinary.reason === 'live-busy'); assert.equal(f.stats.overlayWrites, 0);
    assert(!(await f.send(3, false, {account:99})).ok); assert.equal(f.window.__ymccSteamLiveBusy, 'parallel-settings-owner');
    const release = receipt(await f.send(3, false)); assert(release.ok && !release.enabled);
    assert.equal(f.window.__ymccSteamLiveBusy, 'parallel-settings-owner'); f.assertReleased();
    assert((await f.send(3, false)).ok); assert.equal(f.window.__ymccSteamLiveBusy, 'parallel-settings-owner');
  });
  for (const change of ['account', 'identity', 'cm', 'settings', 'manager', 'store', 'document', 'defaultView', 'closed', 'callback-list', 'setter'])
    await test(`light-gamepad-lease: ${change} identity change fails open at the actual consumer`, async () => {
      const f = leaseFixture(); await f.send(1); const old = f.window.__ymccLightGamepadLease;
      if (change === 'account') f.settings.m_CMInterface.steamid.GetAccountID = () => 43;
      if (change === 'identity') f.settings.m_CMInterface.steamid = {GetAccountID:()=>42};
      if (change === 'cm') f.settings.m_CMInterface = {steamid:f.settings.m_CMInterface.steamid};
      if (change === 'settings') f.window.settingsStore = {...f.settings};
      if (change === 'manager') f.window.SteamUIStore.m_GamepadNavigationManager = {...f.manager};
      if (change === 'store') f.window.SteamUIStore = {...f.window.SteamUIStore};
      if (change === 'document') f.window.document = {defaultView:f.window};
      if (change === 'defaultView') f.window.document.defaultView = {};
      if (change === 'closed') f.window.closed = true;
      if (change === 'callback-list') f.manager.m_rgCatchAllGamepadInput = [...f.manager.m_rgCatchAllGamepadInput];
      if (change === 'setter') f.manager.SetCatchAllGamepadInput = () => {throw Error('replaced');};
      f.probe(); assert.equal(f.events.length, 18); assert.equal(old.enabled, false);
      assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0); assert.equal(old.callback(), false);
      assert.deepEqual(f.manager.m_rgCatchAllGamepadInput, [f.foreign]);
      assert.equal(f.window.__ymccLightGamepadLease.serial, 1);
    });
  await test('light-gamepad-lease: pagehide cancels timeout and hook and cannot reenable the same document', async () => {
    const f = leaseFixture(); await f.send(1); const old = f.window.__ymccLightGamepadLease;
    for (const callback of [...f.listeners]) callback(); old.pagehide(); f.assertReleased();
    assert(!(await f.send(2)).ok); f.assertReleased(); assert.equal(f.window.__ymccLightGamepadLease.serial, 2);
  });
  for (const missing of ['manager-data', 'setter', 'callback-data', 'document'])
    await test(`light-gamepad-lease: unavailable ${missing} refuses without invoking lazy getters`, async () => {
      const f = leaseFixture();
      if (missing === 'manager-data') Object.defineProperty(f.window.SteamUIStore, 'm_GamepadNavigationManager', {get(){throw Error('manager getter used');}});
      if (missing === 'setter') f.manager.SetCatchAllGamepadInput = undefined;
      if (missing === 'callback-data') Object.defineProperty(f.manager, 'm_rgCatchAllGamepadInput', {get(){throw Error('callback getter used');}});
      if (missing === 'document') delete f.window.document;
      const result = receipt(await f.send(1)); assert(!result.ok && !result.enabled); assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
    });
  for (const failure of ['throw-after-push', 'bad-handle', 'no-registration', 'double-registration'])
    await test(`light-gamepad-lease: registration ${failure} removes only its own hook`, async () => {
      const f = leaseFixture(), setter = f.manager.SetCatchAllGamepadInput;
      f.manager.SetCatchAllGamepadInput = function(callback) {
        if (failure === 'no-registration') return {Unregister(){}};
        const handle = setter.call(this, callback);
        if (failure === 'throw-after-push') throw Error('registration-failed');
        if (failure === 'bad-handle') return {};
        if (failure === 'double-registration') setter.call(this, callback);
        return handle;
      };
      const result = receipt(await f.send(1)); assert(!result.ok && !result.enabled); f.assertReleased();
    });
  for (const failure of ['throw', 'undefined'])
    await test(`light-gamepad-lease: timer ${failure} unregisters the hook and tombstones the attempt`, async () => {
      const f = leaseFixture(); f.clock.timerFailure = failure;
      const result = receipt(await f.send(1)); assert(!result.ok && !result.enabled); f.assertReleased();
      f.clock.timerFailure = false; assert(!(await f.send(1)).ok); assert((await f.send(2)).ok); f.advance(3000); f.assertReleased();
    });
  await test('light-gamepad-lease: listener failure and registration overrun return failure with no hook residue', async () => {
    const f = leaseFixture(); f.clock.listenerFailure = true;
    assert(!receipt(await f.send(1)).ok); f.assertReleased();
    f.clock.listenerFailure = false; const setter = f.manager.SetCatchAllGamepadInput;
    f.manager.SetCatchAllGamepadInput = function(callback) { const handle = setter.call(this, callback); f.advance(3000); return handle; };
    assert(!receipt(await f.send(2)).ok); f.assertReleased();
  });
  await test('light-gamepad-lease: account changes during the final receipt cannot report successful acquisition', async () => {
    const f = leaseFixture(); let reads = 0;
    f.settings.m_CMInterface.steamid.GetAccountID = () => ++reads < 4 ? 42 : 43;
    const result = receipt(await f.send(1)); assert(!result.ok && !result.enabled); f.assertReleased();
  });
  await test('light-gamepad-lease: cancellation failure never reports success and a late timer cannot revoke a successor', async () => {
    const f = leaseFixture(); await f.send(1); const late = f.scheduled[0]; f.clock.cancelFailure = true;
    const result = receipt(await f.send(2, false)); assert(!result.ok && result.mutated && !result.enabled); assert.equal(f.manager.m_rgCatchAllGamepadInput.length, 1);
    f.clock.cancelFailure = false; assert((await f.send(2, false)).ok); assert((await f.send(3)).ok);
    late.callback(); f.assertSuppressed(); f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: unregister exception is failure even when owned-callback fallback succeeds', async () => {
    const f = leaseFixture(), setter = f.manager.SetCatchAllGamepadInput;
    f.manager.SetCatchAllGamepadInput = function(callback) { setter.call(this, callback); return {Unregister(){throw Error('unregister-failed');}}; };
    assert((await f.send(1)).ok); const result = receipt(await f.send(2, false)); assert(!result.ok && result.mutated && !result.enabled); f.assertReleased();
  });
  await test('light-gamepad-lease: pre-hook down is naturally released without synthesized input', async () => {
    const f = leaseFixture(); f.dispatch(true, buttons.OK);
    assert.equal(f.events.length, 1); assert.equal(f.events[0].type, 'vgp_onbuttondown');
    await f.send(1); f.dispatch(false, buttons.OK);
    assert.equal(f.events.length, 2); assert.equal(f.events[1].type, 'vgp_onbuttonup');
    await f.send(2, false); assert.equal(f.events.length, 2);
    buttonBalance = { status:'RESOLVED_NATURAL_UP', priorDownDispatched:1, hookedUpDispatched:1, syntheticEvents:0 };
    f.assertReleased();
  });
  await test('light-gamepad-lease: disabled-hook negative control is caught by actual Valve consumer leakage', async () => {
    const hook = 'dispatch.repeat === repeat && dispatch.block'; assert.equal(source.split(hook).length, 2);
    const f = leaseFixture(source.replace(hook, 'dispatch.repeat === repeat && false'));
    assert((await f.send(1)).ok);
    assert.throws(f.assertSuppressed, error => error instanceof assert.AssertionError && /actual Valve consumer leaked/.test(error.message));
    assert.equal(f.events.length, 18); negativeControls.push({ name:'disabled-hook', detected:true, actualConsumerLeakedEvents:f.events.length });
    f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: actual native input consumer updates held state before the natural prior UP', async () => {
    const f = leaseFixture(); f.gamepadSource.HandleControllerInputMessages(1, buttons.OK, true, 0, 0);
    assert.equal(f.events.length, 1); assert.equal(f.gamepadSource.m_rgControllers.get(1).activeButtons[buttons.OK], true);
    assert((await f.send(1)).ok); assert.equal(f.events.length, 1);
    f.gamepadSource.HandleControllerInputMessages(1, buttons.OK, false, 0, 0);
    assert.equal(f.gamepadSource.m_rgControllers.get(1).activeButtons[buttons.OK], false);
    assert.equal(f.events.length, 2); assert.equal(f.events[1].type, 'vgp_onbuttonup');
    f.dispatch(false, buttons.OK); assert.equal(f.events.length, 2, 'prior UP can be allowed only once');
    assert((await f.send(2, false)).ok); assert.equal(f.events.length, 2); f.assertReleased();
  });
  await test('light-gamepad-lease: controller-specific prior UP never pays another controller blocked DOWN', async () => {
    const f = leaseFixture(); f.dispatch(true, buttons.OK, gamepadType, 1); assert((await f.send(1)).ok);
    f.dispatch(true, buttons.OK, gamepadType, 2); assert.equal(f.events.length, 1);
    f.dispatch(false, buttons.OK, gamepadType, 2); assert.equal(f.events.length, 1);
    f.dispatch(true, buttons.OK, gamepadType, 1, true); assert.equal(f.events.length, 1);
    f.dispatch(false, buttons.OK, gamepadType, 1); assert.equal(f.events.length, 2);
    const release = receipt(await f.send(2, false)); assert(release.ok && !release.releasing); f.assertReleased();
  });
  await test('light-gamepad-lease: keyboard mouse and VR dispatch sources pass unchanged through actual action', async () => {
    const f = leaseFixture(); assert((await f.send(1)).ok);
    for (const sourceType of [keyboardType, 3, 99]) { const before = f.events.length; f.probe(f.manager, sourceType); assert.equal(f.events.length - before, 18); }
    assert.equal(f.window.__ymccLightGamepadLease.blockedDown.size, 0); f.assertSuppressed();
    assert((await f.send(2, false)).ok); f.assertReleased();
  });
  await test('light-gamepad-lease: tail blocks only held blocked repeats and UP while new gamepad keys work', async () => {
    const f = leaseFixture(); assert((await f.send(1)).ok); f.dispatch(true, buttons.OK);
    const tail = receipt(await f.send(2, false)); assert(tail.ok && !tail.enabled && tail.releasing && tail.pendingReleaseCount === 1);
    receipts.tail = tail; assert.equal(f.events.length, 0);
    f.dispatch(true, buttons.OK, gamepadType, 1, true); assert.equal(f.events.length, 0);
    f.dispatch(true, buttons.CANCEL); f.dispatch(false, buttons.CANCEL); assert.equal(f.events.length, 2);
    f.dispatch(false, buttons.OK); assert.equal(f.events.length, 2, 'blocked DOWN matching UP must not leak');
    const settled = receipt(await f.send(2, false)); assert(settled.ok && !settled.enabled && !settled.releasing && settled.pendingReleaseCount === 0);
    assert.equal(Object.hasOwn(f.manager, 'OnButtonActionInternal'), false); f.assertReleased();
  });
  await test('light-gamepad-lease: tail keeps two controllers separate and settles only after both matching UPs', async () => {
    const f = leaseFixture(); await f.send(1); f.dispatch(true, buttons.OK, gamepadType, 1); f.dispatch(true, buttons.OK, gamepadType, 2);
    let result = receipt(await f.send(2, false)); assert(result.releasing && result.pendingReleaseCount === 2);
    f.dispatch(false, buttons.OK, gamepadType, 2); assert.equal(f.events.length, 0);
    result = receipt(await f.send(2, false)); assert(result.releasing && result.pendingReleaseCount === 1);
    f.dispatch(false, buttons.OK, gamepadType, 1); assert.equal(f.events.length, 0); f.assertReleased();
  });
  await test('light-gamepad-lease: ON renewal carries held sets without reclassifying blocked DOWN as prior UP', async () => {
    const f = leaseFixture(); f.dispatch(true, buttons.CANCEL); await f.send(1); f.dispatch(true, buttons.OK);
    f.advance(750); assert((await f.send(2)).ok); const current = f.window.__ymccLightGamepadLease;
    assert.equal(current.priorUp.size, 1); assert.equal(current.blockedDown.size, 1);
    f.dispatch(true, buttons.CANCEL, gamepadType, 1, true); assert.equal(current.blockedDown.size, 1);
    f.dispatch(false, buttons.OK); assert.equal(f.events.length, 1);
    f.dispatch(false, buttons.CANCEL); assert.equal(f.events.length, 2);
    assert((await f.send(3, false)).ok); f.assertReleased();
  });
  await test('light-gamepad-lease: repeated OFF and OFF renewal retain tail and a bounded single watchdog', async () => {
    const f = leaseFixture(); await f.send(1); f.dispatch(true, buttons.OK); const off = f.request(2, false);
    assert(receipt(await f.fn(off)).releasing); f.advance(750);
    const duplicate = receipt(await f.fn(off)); assert(duplicate.releasing && !duplicate.mutated && duplicate.remainingMs === 2250);
    const renewed = receipt(await f.send(3, false)); assert(renewed.releasing && renewed.remainingMs === 3000 && renewed.pendingReleaseCount === 1);
    assert.equal(f.timers.size, 1); assert.equal(f.listeners.size, 1); assert.equal(f.manager.m_rgCatchAllGamepadInput.length, 2);
    const current = f.window.__ymccLightGamepadLease;
    assert(!(await f.send(99, false, {expiresAt:f.clock.wall})).ok); assert.equal(f.window.__ymccLightGamepadLease, current);
    assert(!(await f.send(1, true, {owner:otherOwner})).ok);
    f.dispatch(false, buttons.OK); assert.equal(f.events.length, 0); f.assertReleased();
  });
  for (const rollback of [false, true]) await test(`light-gamepad-lease: native bounded OFF keeps total deadline with wall rollback ${rollback}`, async () => {
    const f = leaseFixture(); f.dispatch(true, buttons.CANCEL); await f.send(1); f.dispatch(true, buttons.OK);
    const deadline = f.clock.mono + 3000; f.advance(500);
    assert.equal(receipt(await f.send(2, false, {expiresAt:f.clock.wall + deadline - f.clock.mono})).remainingMs, 2500);
    f.dispatch(false, buttons.CANCEL); assert.equal(f.events.length, 2);
    if (rollback) f.clock.wall -= 10000;
    for (const serial of [3, 4, 5]) {
      f.advance(750); const current = receipt(await f.send(serial, false, {expiresAt:f.clock.wall + deadline - f.clock.mono}));
      assert(current.ok && current.releasing && !current.enabled && current.pendingReleaseCount === 1);
      assert.equal(current.remainingMs, deadline - f.clock.mono);
      assert.equal(f.window.__ymccLightGamepadLease.deadline, deadline);
      assert.equal(f.timers.size, 1); assert.equal(f.listeners.size, 1);
      const before = f.events.length; f.dispatch(true, buttons.DIR_RIGHT); f.dispatch(false, buttons.DIR_RIGHT);
      assert.equal(f.events.length, before + 2); f.dispatch(true, buttons.OK, gamepadType, 1, true);
      assert.equal(f.events.length, before + 2);
    }
    f.advance(250); f.assertReleased(); assert(!receipt(await f.send(6, false)).releasing); f.assertReleased();
    assert(!(await f.send(5, false)).ok); f.assertReleased();
  });
  await test('light-gamepad-lease: delayed old disabled serial cannot release reentered held session', async () => {
    const f = leaseFixture(); await f.send(1); f.dispatch(true, buttons.OK); const oldRelease = f.request(2, false);
    assert(receipt(await f.fn(oldRelease)).releasing); f.dispatch(true, buttons.CANCEL); f.advance(750);
    assert(receipt(await f.send(3)).enabled); const replacement = f.window.__ymccLightGamepadLease;
    const denied = await f.fn(oldRelease); assert(!denied.ok && !denied.mutated);
    assert.equal(f.window.__ymccLightGamepadLease, replacement); assert.equal(replacement.blockedDown.size, 1);
    assert.equal(replacement.priorUp.size, 1); f.dispatch(false, buttons.OK); assert.equal(f.events.length, 1);
    f.dispatch(false, buttons.CANCEL); assert.equal(f.events.length, 2);
    assert((await f.send(4, false)).ok); f.assertReleased();
  });
  await test('light-gamepad-lease: tail reentry carries old blocked keys and newly allowed held keys', async () => {
    const f = leaseFixture(); await f.send(1); f.dispatch(true, buttons.OK); assert(receipt(await f.send(2, false)).releasing);
    f.dispatch(true, buttons.CANCEL); assert.equal(f.events.length, 1);
    assert(receipt(await f.send(3)).enabled); const current = f.window.__ymccLightGamepadLease;
    assert.equal(current.blockedDown.size, 1); assert.equal(current.priorUp.size, 1);
    f.dispatch(false, buttons.OK); assert.equal(f.events.length, 1);
    f.dispatch(false, buttons.CANCEL); assert.equal(f.events.length, 2);
    assert((await f.send(4, false)).ok); f.assertReleased();
  });
  await test('light-gamepad-lease: prior UP never forces a release tail and foreign catchalls can still veto', async () => {
    const f = leaseFixture(); f.dispatch(true, buttons.OK); await f.send(1);
    const foreign = f.manager.SetCatchAllGamepadInput(() => true);
    f.dispatch(false, buttons.OK); assert.equal(f.events.length, 1); assert.equal(f.window.__ymccLightGamepadLease.priorUp.size, 0);
    foreign.Unregister(); const settled = receipt(await f.send(2, false)); assert(!settled.releasing); f.assertReleased();
    const g = leaseFixture(); g.dispatch(true, buttons.OK); await g.send(1);
    assert(!receipt(await g.send(2, false)).releasing); assert.equal(g.events.length, 1);
    g.dispatch(false, buttons.OK); assert.equal(g.events.length, 2); g.assertReleased();
  });
  for (const stop of ['timeout', 'pagehide', 'account']) await test(`light-gamepad-lease: ${stop} clears a live tail hook wrapper timer and listener`, async () => {
    const f = leaseFixture(); await f.send(1); f.dispatch(true, buttons.OK); assert(receipt(await f.send(2, false)).releasing);
    if (stop === 'timeout') f.advance(3000);
    if (stop === 'pagehide') for (const callback of [...f.listeners]) callback();
    if (stop === 'account') { f.settings.m_CMInterface.steamid.GetAccountID = () => 43; f.dispatch(false, buttons.OK); }
    assert.equal(Object.hasOwn(f.manager, 'OnButtonActionInternal'), false); f.assertReleased();
  });
  await test('light-gamepad-lease: exact own action descriptor is restored after release', async () => {
    const f = leaseFixture(), original = f.manager.OnButtonActionInternal;
    Object.defineProperty(f.manager, 'OnButtonActionInternal', {value:original,writable:true,configurable:true,enumerable:false});
    const descriptor = Object.getOwnPropertyDescriptor(f.manager, 'OnButtonActionInternal');
    assert((await f.send(1)).ok); assert((await f.send(2, false)).ok);
    assert.deepEqual(Object.getOwnPropertyDescriptor(f.manager, 'OnButtonActionInternal'), descriptor); f.assertReleased();
  });
  await test('light-gamepad-lease: external replacement wrapping ours survives while ours becomes inert', async () => {
    const f = leaseFixture(); await f.send(1); const ours = f.manager.OnButtonActionInternal;
    const foreign = function(...args) { return ours.apply(this,args); }; f.manager.OnButtonActionInternal = foreign;
    f.dispatch(true, buttons.OK); f.dispatch(false, buttons.OK); assert.equal(f.events.length, 2);
    assert.equal(f.manager.OnButtonActionInternal, foreign); assert.equal(f.window.__ymccLightGamepadLease.enabled, false);
    f.assertReleased(); assert.equal(f.manager.OnButtonActionInternal, foreign);
  });
  for (const change of ['flags', 'accessor']) await test(`light-gamepad-lease: dispose preserves later external descriptor ${change}`, async () => {
    const f = leaseFixture(); await f.send(1); const lease = f.window.__ymccLightGamepadLease;
    const ours = f.manager.OnButtonActionInternal; let getterReads = 0;
    const descriptor = change === 'flags' ? {value:ours,writable:false,configurable:true,enumerable:true} :
      {get(){ getterReads++; return ours; },configurable:true,enumerable:true};
    Object.defineProperty(f.manager, 'OnButtonActionInternal', descriptor);
    const installedDescriptor = Object.getOwnPropertyDescriptor(f.manager, 'OnButtonActionInternal');
    assert.equal(lease.dispose(), true); assert.equal(getterReads, 0, 'dispose evaluated foreign action getter');
    assert.deepEqual(Object.getOwnPropertyDescriptor(f.manager, 'OnButtonActionInternal'), installedDescriptor);
    assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
    assert.deepEqual(f.manager.m_rgCatchAllGamepadInput, [f.foreign]);
    assert.equal(lease.callback(), false); f.assertReleased();
  });
  for (const kind of ['sources', 'type-method', 'controllers', 'held-schema']) await test(`light-gamepad-lease: unsupported ${kind} fails without retaining owned resources`, async () => {
    const f = leaseFixture();
    if (kind === 'sources') delete f.manager.m_rgGamepadInputSources;
    if (kind === 'type-method') { f.gamepadSource.GetType = () => gamepadType; delete f.gamepadSource.GetSourceType; }
    if (kind === 'controllers') f.gamepadSource.m_rgControllers = {};
    if (kind === 'held-schema') f.gamepadSource.m_rgControllers.get(1).activeButtons[buttons.OK] = 1;
    const result = receipt(await f.send(1)); assert(!result.ok && !result.enabled && !result.releasing);
    assert.equal(Object.hasOwn(f.manager, 'OnButtonActionInternal'), false);
    assert.equal(f.manager.m_rgCatchAllGamepadInput.length, 1); assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
  });
  await test('light-gamepad-lease: missing prior UP exception negative control catches actual consumer imbalance', async () => {
    const exception = 'block = false;\n                  lease.priorUp.delete(key);'; assert.equal(source.split(exception).length, 2);
    const f = leaseFixture(source.replace(exception, 'block = true;\n                  lease.priorUp.delete(key);'));
    f.dispatch(true, buttons.OK); assert((await f.send(1)).ok); f.dispatch(false, buttons.OK);
    assert.throws(() => assert.equal(f.events.length, 2, 'actual prior UP balance failed'), error => error instanceof assert.AssertionError);
    assert.equal(f.events.length, 1); negativeControls.push({name:'missing-prior-up',detected:true,actualDownEvents:1,actualUpEvents:0});
    f.advance(3000); f.assertReleased();
  });
  await test('light-gamepad-lease: bounded lifecycle storms preserve held tails and reclaim all owned resources', async () => {
    const sequences = [[true,true,false,false,true,false], [false,true,false,true,true,false],
      [true,false,true,false,true,true], [false,false,true,true,false,true]];
    const stops = ['held-up', 'account', 'pagehide', 'window', 'monotonic', 'wall', 'watchdog'];
    for (const [sequenceIndex, sequence] of sequences.entries()) for (const stop of stops) {
      const f = leaseFixture();
      const native = (down, button, controller = 1) => f.gamepadSource.HandleControllerInputMessages(controller, button, down, 0, 0);
      native(true, buttons.CANCEL);
      let serial = 1, priorHeld = true;
      assert(receipt(await f.send(serial)).enabled);
      native(true, buttons.OK); native(true, buttons.DIR_RIGHT, 2);
      let nested = false;
      const reentrant = f.manager.SetCatchAllGamepadInput(() => {
        if (!nested) {
          nested = true;
          try { f.dispatch(true, buttons.CANCEL, keyboardType); } finally { nested = false; }
        }
        return false;
      });
      const beforeNested = f.events.length;
      f.dispatch(true, buttons.OK, gamepadType, 1, true);
      assert.equal(f.events.length, beforeNested + 1, 'nested dispatch corrupted outer suppression');
      assert.equal(f.events.at(-1).button, buttons.CANCEL);
      assert.equal(f.window.__ymccLightGamepadLease.dispatch, null);
      reentrant.Unregister();
      const deadline = f.clock.mono + 3000;
      for (let step = 0; step < 24; step++) {
        const enabled = sequence[step % sequence.length], previous = f.window.__ymccLightGamepadLease;
        const oldTimer = f.scheduled.at(-1);
        f.advance(11, false);
        const request = f.request(++serial, enabled, {expiresAt:f.clock.wall + deadline - f.clock.mono});
        const current = receipt(await f.fn(request));
        assert(current.ok && current.enabled === enabled && current.releasing === !enabled);
        assert.equal(current.pendingReleaseCount, 2);
        assert.equal(current.remainingMs, deadline - f.clock.mono);
        const lease = f.window.__ymccLightGamepadLease, scheduledCount = f.scheduled.length;
        const duplicate = receipt(await f.fn(request));
        assert(duplicate.ok && !duplicate.mutated);
        assert.equal(f.scheduled.length, scheduledCount);
        for (const stale of [f.request(serial - 1, !enabled), f.request(serial + 1000, false, {owner:otherOwner}),
          f.request(serial + 1000, true, {owner:otherOwner})]) {
          const denied = receipt(await f.fn(stale)); assert(!denied.ok && !denied.mutated);
          assert.equal(f.window.__ymccLightGamepadLease, lease);
        }
        oldTimer.callback(); previous.pagehide(); assert.equal(previous.callback(), false);
        assert.equal(f.window.__ymccLightGamepadLease, lease);
        assert.equal(lease.deadline, deadline);
        assert.equal(lease.dispatch, null);
        assert.equal(f.timers.size, 1); assert.equal(f.listeners.size, 1);
        assert.equal(f.manager.m_rgCatchAllGamepadInput.length, 2);
        assert.equal(f.manager.m_rgCatchAllGamepadInput.filter(callback => callback === lease.callback).length, 1);
        let before = f.events.length;
        f.dispatch(true, buttons.OK, gamepadType, 1, true);
        f.dispatch(true, buttons.DIR_RIGHT, gamepadType, 2, true);
        assert.equal(f.events.length, before, 'storm leaked held repeats');
        if (enabled && priorHeld) {
          native(false, buttons.CANCEL); priorHeld = false;
          assert.equal(f.events.length, before + 1, 'reentry lost natural prior UP');
        } else if (!enabled && !priorHeld) {
          native(true, buttons.CANCEL); priorHeld = true;
          assert.equal(f.events.length, before + 1, 'tail blocked a fresh key');
        }
      }
      if (f.window.__ymccLightGamepadLease.enabled)
        assert(receipt(await f.send(++serial, false, {expiresAt:f.clock.wall + deadline - f.clock.mono})).releasing);
      const tail = f.window.__ymccLightGamepadLease;
      if (stop === 'held-up') {
        const before = f.events.length;
        native(false, buttons.DIR_RIGHT, 2);
        assert.equal(tail.blockedDown.size, 1); assert.equal(f.timers.size, 1);
        native(false, buttons.OK);
        assert.equal(f.events.length, before, 'tail leaked matching blocked UP');
      }
      if (stop === 'account') { f.settings.m_CMInterface.steamid.GetAccountID = () => 43; native(false, buttons.OK); }
      if (stop === 'pagehide') for (const callback of [...f.listeners]) callback();
      if (stop === 'window') { f.window.closed = true; native(false, buttons.OK); }
      if (stop === 'monotonic') { f.clock.mono = deadline + 1; f.clock.wall -= 50000; native(false, buttons.OK); }
      if (stop === 'wall') { f.clock.wall += 3001; native(false, buttons.OK); }
      if (stop === 'watchdog') f.advance(deadline - f.clock.mono);
      for (const timer of f.scheduled) timer.callback();
      assert.equal(tail.enabled, false); assert.equal(tail.releasing, false); assert.equal(tail.callback(), false);
      assert.equal(Object.hasOwn(f.manager, 'OnButtonActionInternal'), false);
      f.assertReleased();
      stormFacts.push({sequence:sequenceIndex, stop, steps:24, serial, simulatedMs:264,
        nativeHeldConsumer:true, staleTimers:f.scheduled.length, timers:0, listeners:0, ownedHooks:0, ownedWrappers:0});
    }
  });
  directedEvidence = { caseFilter, defaultGroupExecuted:false, productionExecution:`complete ${sourcePath}`, sourcePath, sourceOverride,
    sourceSha256:createHash('sha256').update(sourceBytes).digest('hex'), executedSourceSha256:createHash('sha256').update(source).digest('hex'),
    selftestSha256:createHash('sha256').update(fs.readFileSync('tools/steam_live_script_selftest.mjs')).digest('hex'),
    consumer:{path:spPath, bytes:spBytes.length, sha256:createHash('sha256').update(spBytes).digest('hex'),
      methods:['OnButtonActionInternal','SetCatchAllGamepadInput','OnButtonDown','OnButtonUp','GetSourceType','HandleControllerInputMessages'],
      inspectedMethods:['RegisterInputSource'], gamepadType, keyboardType,
      methodsSha256:createHash('sha256').update([setterSource,actionSource,downSource,upSource,sourceTypeMethod,nativeInputMethod,registerSource].join('\n')).digest('hex'), buttons},
    receipts, negativeControls, buttonBalance, stormFacts, elapsedMs:performance.now()-started, node:process.version,
    scope:'steam-gamepad-navigation', deviceOperations:0, unknown:['raw-axis-and-other-consumers','physical-input','all-SteamInput','all-analog-stick-APIs','real-Steam','native-CDP-integration','generated-header-not-run'] };
} else {
await test('actual embedded script is in sync',async()=>{const header=fs.readFileSync('native/steam_live_script.h','utf8');const chunks=[...header.split('inline constexpr const char kUiModeScript')[0].matchAll(/R"YMSTEAM\(([\s\S]*?)\)YMSTEAM"/g)].map(m=>m[1]);assert.equal(chunks.join(''),source.trimEnd());assert(chunks.every(c=>Buffer.byteLength(c)<=8192));});
await test('native edits/save use exact Steam desktop source/setting and preserve unrelated values',async()=>{const f=fixture(),r=await f.fn(f.request);assert(r.ok);assert(r.saved);assert.equal(r.percent,137);assert.equal(r.controllerIndex,4);assert.equal(f.stats.edits,1);assert.equal(f.stats.saves,1);assert.equal(f.group.settings[1].int_value,77);assert(!f.window.__ymccSteamLiveBusy);});
await test('read and same-value write do not modify or save',async()=>{const f=fixture();assert((await f.fn({...f.request,operation:'mouse.get'})).ok);assert((await f.fn({...f.request,percent:145})).ok);assert.equal(f.stats.edits,0);assert.equal(f.stats.saves,0);});
await test('current 323 is readable, never automatically clamped',async()=>{const f=fixture();f.group.settings[0].int_value=323;const r=await f.fn({...f.request,operation:'mouse.get'});assert.equal(r.percent,323);assert.equal(f.stats.edits,0);});
for (const percent of [1,100,300]) await test(`UI write boundary ${percent} goes through native and readback`,async()=>{const f=fixture();assert((await f.fn({...f.request,percent})).ok);assert.equal(f.stats.saves,1);});
for (const percent of [0,301,1.5,4294967297]) await test(`invalid request ${percent} never mutates`,async()=>{const f=fixture();const r=await f.fn({...f.request,percent});assert.equal(r.reason,'invalid-sensitivity');assert(!r.mutated);assert.equal(f.stats.edits,0);});
await test('dirty/preview/game editor conflicts never load or mutate',async()=>{for(const kind of ['dirty','preview','game']){const f=fixture();if(kind==='dirty')f.s.m_nEditNumber=1;if(kind==='preview')f.s.PreviewedConfiguration={};if(kind==='game')f.s.EditingConfigurationAppId=123;const r=await f.fn(f.request);assert.equal(r.reason,'live-editor-busy');assert.equal(f.stats.loads,0);assert.equal(f.stats.saves,0);}});
await test('zero live account during Steam reconnect is temporarily not ready, not a real account switch',async()=>{
 const f=fixture();f.window.settingsStore.m_CMInterface.steamid.GetAccountID=()=>0;
 const r=await f.fn({operation:'sleep.inspect',account:42,appids:[]});
 assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-session-starting');assert.equal(f.stats.edits+f.stats.saves+f.stats.overlayWrites,0);
});
await test('account drift never mutates another account',async()=>{const f=fixture(),r=await f.fn({...f.request,account:43});assert.equal(r.reason,'steam-account-changed');assert.equal(f.stats.edits,0);});
await test('ambiguous/wrong devices never guessed',async()=>{for(const controllers of [[],[{eControllerType:30,nControllerIndex:0}],[{eControllerType:2,nControllerIndex:0},{eControllerType:2,nControllerIndex:1}]]){const f=fixture({controllers}),r=await f.fn(f.request);assert(!r.ok);assert.equal(f.stats.edits,0);}});
await test('wrong layout, mode, mode shift, duplicate source/setting refused',async()=>{for(const kind of ['url','mode','shift','source','setting']){const f=fixture();if(kind==='url')f.cfg.url+='wrong';if(kind==='mode')f.group.mode=4;if(kind==='shift')f.group.mode_shift=true;if(kind==='source')f.cfg.sets[0].source_bindings.push({...f.cfg.sets[0].source_bindings[0]});if(kind==='setting')f.group.settings.push({...f.group.settings[0]});assert(!(await f.fn(f.request)).ok);assert.equal(f.stats.edits,0);}});
await test('changed runtime baseline wins over stale caller',async()=>{const f=fixture(),r=await f.fn({...f.request,baseline:119});assert.equal(r.reason,'desktop-sensitivity-changed');assert.equal(f.stats.edits,0);});
await test('Steam clamping/rejecting a value is never saved/reported as success',async()=>{const f=fixture({clamp:true}),r=await f.fn({...f.request,percent:1});assert.equal(r.reason,'live-value-not-accepted');assert(r.mutated);assert.equal(f.stats.saves,0);});
await test('concurrent edit is not saved on behalf of the other UI',async()=>{const f=fixture({concurrent:true}),r=await f.fn(f.request);assert.equal(r.reason,'live-editor-changed');assert.equal(f.stats.saves,0);});
await test('timeout is bounded, marked uncertain, lock released',async()=>{const f=fixture({timeout:true}),r=await f.fn(f.request);assert.equal(r.reason,'live-timeout');assert(r.mutated);assert(!f.window.__ymccSteamLiveBusy);});
await test('same-context concurrency is rejected',async()=>{const f=fixture();f.window.__ymccSteamLiveBusy='other';assert.equal((await f.fn(f.request)).reason,'live-busy');assert.equal(f.stats.edits,0);});
await test('overlay read/set/noop uses Steam settings wrapper and native callback value',async()=>{const f=fixture();assert.equal((await f.fn({operation:'overlay.get',account:42})).value,0);assert((await f.fn({operation:'overlay.set',account:42,enabled:true})).ok);assert.equal(f.stats.overlayWrites,1);assert((await f.fn({operation:'overlay.set',account:42,enabled:true})).ok);assert.equal(f.stats.overlayWrites,1);assert.equal(f.stats.edits,0);});

await test('sleep inspection is read-only and never proves PID binding or game input',async()=>{
  const f=fixture();f.window.SteamUIStore={m_runningAppIDs:new Set([123,456]),WindowStore:{GetAppWindowIDs:()=>[7,8]}};
  f.window.appStore={m_mapApps:new Map([[123,{display_name:'Test',local_per_client_data:{display_status:2},selected_client_display_status:3,most_available_client_display_status:4,app_type:1}]])};
  const before=JSON.stringify([...f.window.SteamUIStore.m_runningAppIDs]);const r=await f.fn({operation:'sleep.inspect',account:42,appids:[123,999]});
  assert(r.ok&&!r.mutated);assert.equal(r.gameInput,'unknown');assert.equal(r.appBinding,'operator-or-native-tracker-supplied-not-proven-by-js');
  assert.equal(r.overviews[0].appid,123);assert.equal(r.overviews[1].overviewAvailable,false);assert.equal(r.overlayEnabled,false);
  assert.equal(JSON.stringify([...f.window.SteamUIStore.m_runningAppIDs]),before);assert.equal(f.stats.overlayWrites+f.stats.edits+f.stats.saves,0);
  assert.deepEqual(Object.keys(r.controllers[0]).sort(),['index','type']);
});
await test('sleep inspection rejects invalid AppIDs before any writes and bounds running candidates',async()=>{
  for(const appids of [[0],[-1],[1.1],[4294967296],['123'],Array(17).fill(1)]){const f=fixture();const r=await f.fn({operation:'sleep.inspect',account:42,appids});assert(!r.ok&&!r.mutated);assert.equal(r.reason,'invalid-steam-appids');}
  const f=fixture();f.window.SteamUIStore={m_runningAppIDs:new Set(Array.from({length:64},(_,n)=>n+1))};f.window.appStore={m_mapApps:new Map()};
  const r=await f.fn({operation:'sleep.inspect',account:42});assert(r.ok);assert.equal(r.runningAppIDs.length,16);assert.equal(r.overviews.length,16);
});
await test('missing Steam stores and drifting account remain unknown and never restart/launch',async()=>{
  const f=fixture();const unavailable=await f.fn({operation:'sleep.inspect',account:42});assert(!unavailable.ok&&!unavailable.mutated);
  f.window.SteamUIStore={m_runningAppIDs:new Set([123])};f.window.appStore={m_mapApps:{get(){f.settings.m_CMInterface.steamid.GetAccountID=()=>43;return undefined}}};
  const drift=await f.fn({operation:'sleep.inspect',account:42});assert.equal(drift.reason,'steam-account-changed');assert(!drift.mutated);assert.equal(f.stats.edits+f.stats.saves+f.stats.overlayWrites,0);
});

const valveScopeSource=fs.readFileSync('tools/fixtures/steam_scope_running_apps_valve_20261011.txt','utf8');
function installSteamScope(f,overviews,rawRunning=[]) {
  f.stats.scopeRuns=0;f.stats.windowRetired=[];
  f.window.appStore={m_mapApps:new Map(overviews.map(o=>[o.appid,o]))};
  const scope=vm.runInNewContext('({'+valveScopeSource+'})',{
    ze:{Ul:{Fi:4,Vv:1}},Ve:{VE:413080},m:{s5U:769},J:{tw:{get allApps(){return overviews}}},
    y:{rf:()=>false},wt:{Debug(){},IsDebugEnabled:()=>false},n:{h5(fn){f.stats.scopeRuns++;fn()},HO:v=>v}
  });
  Object.assign(scope,{m_runningAppIDs:[...rawRunning],m_remoteClientStreams:[],
    m_WindowStore:{BHasAppWindow:()=>false,OnAppNoLongerRunning:id=>f.stats.windowRetired.push(id)},
    WindowStore:{GetAppWindowIDs:()=>[]}});
  Object.assign(scope.m_WindowStore,scope.WindowStore);scope.WindowStore=scope.m_WindowStore;
  f.window.SteamUIStore=scope;return scope;
}
await test('log case signed shortcut ID is canonicalized, keyed overview/window lookup keeps signed key',async()=>{
  const f=fixture();const id=2399932135,signed=-1895035161;let windowKey;
  f.window.SteamUIStore={m_runningAppIDs:[signed,id,signed],WindowStore:{GetAppWindowIDs:key=>{windowKey=key;return [12932]}}};
  f.window.SteamUIStore.m_WindowStore=f.window.SteamUIStore.WindowStore;
  f.window.appStore={m_mapApps:new Map([[signed,{appid:signed,display_name:'TMNT',local_per_client_data:{display_status:4},selected_per_client_data:{display_status:11},display_status:4}]])};
  const r=await f.fn({operation:'sleep.inspect',account:42});assert(r.ok&&!r.mutated);assert.deepEqual([...r.runningAppIDs],[id]);
  assert(r.signedAliasesNormalized);assert.equal(r.overviews[0].overviewKey,signed);assert.equal(windowKey,signed);
  assert(r.overviews[0].localRunning&&r.overviews[0].inRunningList);assert.equal(r.overviews[0].selectedDisplayStatus,11);
});
await test('signed32 boundaries and native apps are preserved; strings/fractions/64bit IDs never rounded',async()=>{
  const f=fixture();f.window.SteamUIStore={m_runningAppIDs:[-2147483648,-1,945360,1,4294967295,0,-2147483649,4294967296,1.5,'10307630032478011392',Number('10307630032478011392')]};f.window.appStore={m_mapApps:new Map()};
  const r=await f.fn({operation:'sleep.inspect',account:42});assert.deepEqual([...r.runningAppIDs],[2147483648,4294967295,945360,1]);assert.equal(r.invalidRunningCount,6);
});
await test('truncated running list still checks explicitly supplied target beyond first 16',async()=>{
  const f=fixture();installSteamScope(f,[{appid:-1895035161,local_per_client_data:{display_status:4}}],[...Array.from({length:20},(_,i)=>i+1),-1895035161]);
  const r=await f.fn({operation:'sleep.inspect',account:42,appids:[2399932135]});assert(r.runningTruncated&&r.overviews[0].inRunningList);
});
await test('Valve native rescope repairs Running backend / missing UI using real installed method, no game launch',async()=>{
  const f=fixture();const scope=installSteamScope(f,[{appid:-1895035161,display_name:'TMNT',local_per_client_data:{display_status:4}},{appid:945360,local_per_client_data:{display_status:11}}],[945360]);
  const r=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135]});assert(r.ok&&r.mutated&&r.refreshed&&r.runtimeAccepted&&!r.healthVerified);
  assert.equal(f.stats.scopeRuns,1);assert.deepEqual([...scope.m_runningAppIDs],[-1895035161]);assert(r.after.overviews[0].inRunningList);assert.equal(r.gameInput,'unknown');
  assert.equal(f.stats.overlayWrites+f.stats.edits+f.stats.saves,0);
});
await test('canonical alias presence does not hide a raw UI overview/running-key mismatch',async()=>{
  const f=fixture();const scope=installSteamScope(f,[{appid:2399932135,local_per_client_data:{display_status:4}}],[-1895035161]);
  const before=await f.fn({operation:'sleep.inspect',account:42,appids:[2399932135]});assert(before.overviews[0].canonicalInRunningList&&!before.overviews[0].inRunningList&&before.overviews[0].runningAliasMismatch);
  const repaired=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135]});assert(repaired.ok&&repaired.mutated);assert.deepEqual([...scope.m_runningAppIDs],[2399932135]);assert.equal(f.stats.scopeRuns,1);
});
await test('conflicting signed and unsigned overview objects remain ambiguous, no state borrowed',async()=>{
  const f=fixture();installSteamScope(f,[{appid:2399932135,local_per_client_data:{display_status:4}}]);
  f.window.appStore.m_mapApps.set(-1895035161,{appid:-1895035161,local_per_client_data:{display_status:11}});
  const before=await f.fn({operation:'sleep.inspect',account:42,appids:[2399932135]});assert(before.overviews[0].aliasConflict&&!before.overviews[0].overviewAvailable);
  const attempted=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135]});assert(!attempted.ok&&!attempted.mutated);assert.equal(f.stats.scopeRuns,0);
});
await test('Launching state can rescope, an already current signed ID does not repeat mutation',async()=>{
  const f=fixture();installSteamScope(f,[{appid:-1895035161,local_per_client_data:{display_status:1}}]);
  const r=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135]});assert(r.ok&&r.mutated);assert.equal(f.stats.scopeRuns,1);
  const again=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135]});assert(again.ok&&!again.mutated&&!again.refreshed);assert.equal(f.stats.scopeRuns,1);
});
await test('ReadyToLaunch/remote Running/unknown local state never fabricate running membership',async()=>{
  for(const local of [11,0,null,undefined]){const f=fixture();const scope=installSteamScope(f,[{appid:2399932135,local_per_client_data:{display_status:local},display_status:4,selected_per_client_data:{display_status:4}}]);
    const r=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135]});assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-backend-not-running');assert.equal(f.stats.scopeRuns,0);assert.equal(scope.m_runningAppIDs.length,0);}
});
await test('contact-bound ReadyToLaunch permits one verified Valve scope and requires live Running readback',async()=>{
 const f=fixture(),data={};let reads=0;Object.defineProperty(data,'display_status',{get(){return ++reads===1?11:4;}});
 const scope=installSteamScope(f,[{appid:-1895035161,gameid:'10307630032478011392',app_type:0x40000000,display_name:'TMNT',local_per_client_data:data}],[]);
 const r=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135],contactRecovery:true,
   contactProof:{connected:true,appid:2399932135,pid:45256,created:'134363500000000000'},
   sleepSessionProcess:{pid:30460,created:'134363400000000000',root:'S:\Steam'}});
 assert(r.ok&&r.mutated&&r.runtimeAccepted&&r.contactRecovery.proofAccepted&&r.contactRecovery.accepted);assert.equal(r.reason,'steam-association-current');assert.equal(f.stats.scopeRuns,1);assert(r.after.overviews[0].localRunning&&r.after.overviews[0].inRunningList);assert.deepEqual([...scope.m_runningAppIDs],[-1895035161]);
});
await test('contact rescope rejects missing or malformed identity proof before any Valve call',async()=>{
 for(const proof of [undefined,{connected:true,appid:945360,pid:45256,created:'134363500000000000'},{connected:true,appid:2399932135,pid:45256,created:'0'}]){
  const f=fixture(),scope=installSteamScope(f,[{appid:2399932135,gameid:'10307630032478011392',app_type:0x40000000,local_per_client_data:{display_status:11}}],[]);
  const r=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135],contactRecovery:true,contactProof:proof,sleepSessionProcess:{pid:30460,created:'134363400000000000',root:'S:\Steam'}});
  assert(!r.ok&&!r.mutated&&r.reason==='steam-contact-proof-rejected');assert.equal(f.stats.scopeRuns,0);assert.equal(scope.m_runningAppIDs.length,0);
 }
});
await test('contact rescope refuses the global Valve scope when an unrelated Running app is present',async()=>{
 const f=fixture(),scope=installSteamScope(f,[{appid:2399932135,gameid:'10307630032478011392',app_type:0x40000000,local_per_client_data:{display_status:11}},{appid:945360,local_per_client_data:{display_status:4}}],[945360]);
 const r=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135],contactRecovery:true,
   contactProof:{connected:true,appid:2399932135,pid:45256,created:'134363500000000000'},
   sleepSessionProcess:{pid:30460,created:'134363400000000000',root:'S:\Steam'}});
 assert(!r.ok&&!r.mutated&&r.reason==='steam-contact-global-running-unsafe');assert.equal(f.stats.scopeRuns,0);assert.deepEqual([...scope.m_runningAppIDs],[945360]);
});
function contactRequest() {return {operation:'sleep.reconcile',account:42,appids:[2399932135],contactRecovery:true,
 contactProof:{connected:true,appid:2399932135,pid:45256,created:'134363500000000000'},
 sleepSessionProcess:{pid:30460,created:'134363400000000000',root:String.raw`S:\Steam`}};}
await test('contact global scope requires an actually empty raw list; malformed and sparse entries never authorize cleanup',async()=>{
 for(const raw of [['945360'],[null],[NaN],new Array(1),[945360,'bad'],Array.from({length:20},(_,i)=>i+1)]){
  const f=fixture(),scope=installSteamScope(f,[{appid:2399932135,gameid:'10307630032478011392',app_type:0x40000000,local_per_client_data:{display_status:11}}],raw);
  const before=[...scope.m_runningAppIDs],r=await f.fn(contactRequest());
  assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-contact-global-running-unsafe');assert.equal(f.stats.scopeRuns,0);assert.deepEqual([...scope.m_runningAppIDs],before);assert.equal(f.stats.windowRetired.length,0);
 }
});
await test('naturally current exact contact is a zero-write success even with another Running app',async()=>{
 for(const raw of [[-1895035161],[-1895035161,945360]]){
  const f=fixture(),scope=installSteamScope(f,[{appid:-1895035161,gameid:'10307630032478011392',app_type:0x40000000,local_per_client_data:{display_status:4}}],raw);
  const r=await f.fn(contactRequest());assert(r.ok&&!r.mutated&&r.runtimeAccepted&&r.contactRecovery.proofAccepted&&r.contactRecovery.accepted);assert.equal(f.stats.scopeRuns,0);assert.deepEqual([...scope.m_runningAppIDs],raw);
 }
});
await test('a contact request becoming Running cannot drop exact GameID or proof checks',async()=>{
 for(const status of [1,4])for(const kind of ['gameid','proof']){
  const f=fixture();installSteamScope(f,[{appid:2399932135,gameid:kind==='gameid'?'10307630032478011393':'10307630032478011392',app_type:0x40000000,local_per_client_data:{display_status:status}}],[]);
  const request=contactRequest();if(kind==='proof')delete request.contactProof;
  const r=await f.fn(request);assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-contact-proof-rejected');assert.equal(f.stats.scopeRuns,0);
 }
});
await test('contact can rescope Launching, but only a Running readback confirms recovery',async()=>{
 for(const status of [1,4]){
  const f=fixture();installSteamScope(f,[{appid:2399932135,gameid:'10307630032478011392',app_type:0x40000000,local_per_client_data:{display_status:status}}],[]);
  const r=await f.fn(contactRequest());
  assert(r.mutated&&r.after.overviews[0].inRunningList);assert.equal(f.stats.scopeRuns,1);
  assert.equal(r.ok,status===4);assert.equal(r.runtimeAccepted,status===4);assert.equal(r.contactRecovery.accepted,status===4);
  if(status===1)assert.equal(r.reason,'steam-contact-rescope-not-confirmed');
 }
});
await test('contact identity changing after Scope remains mutated but unconfirmed',async()=>{
 for(const kind of ['gameid','type','replacement']){
  const f=fixture(),data={};let reads=0;const overview={appid:2399932135,gameid:'10307630032478011392',app_type:0x40000000,local_per_client_data:data};
  Object.defineProperty(data,'display_status',{get(){if(++reads===2)Promise.resolve().then(()=>{
    if(kind==='gameid')overview.gameid='10307630032478011393';
    if(kind==='type')overview.app_type=0;
    if(kind==='replacement')f.window.appStore.m_mapApps.set(2399932135,{...overview,gameid:'10307630032478011393'});
   });return 4;}});
  installSteamScope(f,[overview],[]);const r=await f.fn(contactRequest());assert(!r.ok&&r.mutated&&!r.runtimeAccepted&&!r.contactRecovery.accepted);assert.equal(r.reason,'steam-contact-rescope-not-confirmed');assert.equal(f.stats.scopeRuns,1);
 }
});
await test('missing target/wrong keyed identity/native UI schema changes all fail closed before mutation',async()=>{
  for(const kind of ['target','overview','identity','method','schema']){const f=fixture();const scope=installSteamScope(f,[{appid:2399932135,local_per_client_data:{display_status:4}}]);
    if(kind==='overview')f.window.appStore.m_mapApps.clear();if(kind==='identity')f.window.appStore.m_mapApps.set(2399932135,{appid:42,local_per_client_data:{display_status:4}});
    if(kind==='method')delete scope.ScopeRunningApps;if(kind==='schema')scope.ScopeRunningApps=function(){throw Error('must not call unknown method')};
    const r=await f.fn({operation:'sleep.reconcile',account:42,appids:kind==='target'?[]:[2399932135]});assert(!r.ok&&!r.mutated);assert.equal(f.stats.scopeRuns,0);}
});
await test('account change during native UI rescope is uncertain, never reported as successful recovery',async()=>{
  const f=fixture();const scope=installSteamScope(f,[{appid:-1895035161,local_per_client_data:{display_status:4}}]);
  Object.defineProperty(scope,'m_remoteClientStreams',{get(){f.settings.m_CMInterface.steamid.GetAccountID=()=>43;return []}});
  const r=await f.fn({operation:'sleep.reconcile',account:42,appids:[2399932135]});assert(!r.ok&&r.mutated);assert.equal(r.reason,'steam-account-changed');
});
await test('script never directly writes running membership or backend status; repair is one Valve call only',async()=>{
  const block=sleepOperationSource();
  assert(!/m_runningAppIDs\.(?:push|splice|add|delete|clear)\(/.test(block));assert(!/display_status\s*=/.test(block));
  assert.equal((block.match(/await bounded\(ui\.ScopeRunningApps\(\)\)/g)||[]).length,1);
  for(const forbidden of ['LaunchApp','RunGame','SetShortcutExe','SetShortcutLaunchOptions','SetShortcutStartDir','Restart','RELEASE_TARGET','PREPARE_TARGET','fan'])assert(!block.includes(forbidden));
});


function inputReturnFixture(options={}) {
  const f=fixture(options),id=options.appid??2399932135,key=options.signed?-1895035161:id;
  const overview={appid:key,gameid:options.gameid??(id===2399932135?'10307630032478011392':String(id)),display_name:'Original game',app_type:id===2399932135?0x40000000:1,local_per_client_data:{display_status:4}};
  const ui=installSteamScope(f,[overview],[key]);ui.GetShowingLockScreen=()=>false;ui.WindowStore.BHasStandaloneKeyboard=()=>false;
  // Existing data caches mirror the verified Valve/MobX field contract. Both
  // passive observation and the actuator's original getter see this same instance.
  f.setActiveWindow=active=>{
    if(!Object.hasOwn(active,'BrowserWindow'))active.BrowserWindow={};
    const nav={RootWindow:active.BrowserWindow};
    ui.m_GamepadNavigationManager={GetActiveContext:()=>nav};ui.NavigationManager=ui.m_GamepadNavigationManager;
    ui.m_WindowStore.m_mapOverlayPopupByPID=new Map();ui.m_WindowStore.m_mapDesiredWindowInstances=new Map([[1,active]]);
    ui.GetFocusedWindowInstance=()=>active;f.active=active;f.nav=nav;
  };
  f.setActiveWindow(options.activeWindow??{MenuStore:{GetOpenSideMenu:()=>0},IsAnyVRWindow:()=>false,IsGamepadUIOverlayWindow:()=>false,IsDesktopOverlayWindow:()=>false,IsControllerConfiguratorWindow:()=>false});
  f.focus={appid:options.focused??413080,overlay:0};f.window.FocusedAppWindowStore={GetFocusedAppID:()=>f.focus.appid,GetFocusedOverlayAppID:()=>f.focus.overlay,GetFocusedOverlayPID:()=>0,GetFocusedWindowID:()=>0};
  f.stats.raises=[];f.stats.configReads=[];
  f.steamClient.Apps={RaiseWindowForGame:gameid=>{f.stats.raises.push(gameid);assert.equal(typeof gameid,'string');if(!options.noReadback)f.focus.appid=id;if(options.accountDrift)f.settings.m_CMInterface.steamid.GetAccountID=()=>43;if(options.deviceDrift)f.window.ControllerStore.GetControllers=()=>[];return options.nativeReturn;}};
  f.steamClient.Input={GetConfigForAppAndController:async (app,index)=>{f.stats.configReads.push({app,index});return {URL:'S:\\Steam\\controller_base\\empty.vdf',eSelectionType:2,strSerialNumber:'NEVER_EXPORT',ProgenitorURL:'SECRET'}}};
  f.s.EditingConfigurationAppId=-1;
  f.inputRequest={operation:'sleep.input-resume',account:42,appids:[id]};return f;
}
function installNativeRecordIdentity(f,full='76561197960265770'){
 class Identity {constructor(value){this.m_ulSteamID=BigInt(value);}GetAccountID(){return 42;}ConvertTo64BitString(){return this.m_ulSteamID.toString()}}
 f.settings.m_CMInterface.steamid=new Identity(full);return f.settings.m_CMInterface.steamid;
}
await test('optional native record channel retains full uint64 only inside private read reply, with no JS persistence or writes',async()=>{
 const f=inputReturnFixture();installNativeRecordIdentity(f);
 const r=await f.fn({...f.inputRequest,operation:'sleep.inspect',nativeRecordIdentityRead:true});
 assert(r.ok&&!r.mutated);assert.equal(r._ymccPrivateNativeRecord.status,'observed');
 assert.equal(r._ymccPrivateNativeRecord.steamid64,'76561197960265770');assert.equal(r._ymccPrivateNativeRecord.gameid64,'10307630032478011392');assert.equal(r._ymccPrivateNativeRecord.appid,2399932135);
 assert.equal(r._ymccPrivateNativeRecord.source,'steam-ui-exact-native-record-identity');
 assert.equal(f.stats.raises.length,0);assert.equal(f.stats.edits,0);assert.equal(f.stats.saves,0);
 assert(!Object.keys(f.window).some(k=>k.startsWith('__ymcc')&&JSON.stringify(f.window[k])?.includes('76561197960265770')));
 const plain=await f.fn({...f.inputRequest,operation:'sleep.inspect'});assert.equal(plain._ymccPrivateNativeRecord,undefined);assert(!JSON.stringify(plain).includes('76561197960265770'));
});
await test('native record identity reads support native games and exact signed shortcut aliases',async()=>{
 for(const options of [{appid:945360},{signed:true}]){
  const f=inputReturnFixture(options);installNativeRecordIdentity(f);
  const r=await f.fn({...f.inputRequest,operation:'sleep.inspect',nativeRecordIdentityRead:true});
  assert(r.ok&&!r.mutated);assert.equal(r._ymccPrivateNativeRecord.status,'observed');assert.equal(r._ymccPrivateNativeRecord.gameid64,options.appid?'945360':'10307630032478011392');
 }
});
await test('unknown full-account getter and malformed or mismatched full account only disable optional diagnostic',async()=>{
 for(const mode of ['schema','missing','zero','overflow','mismatch']){
  const f=inputReturnFixture();const id=installNativeRecordIdentity(f,mode==='zero'?'0':mode==='overflow'?'18446744073709551616':mode==='mismatch'?'76561197960265771':undefined);
  if(mode==='schema')id.ConvertTo64BitString=function(){return '76561197960265770'};
  if(mode==='missing')delete f.settings.m_CMInterface.steamid;
  const r=await f.fn({...f.inputRequest,operation:'sleep.inspect',nativeRecordIdentityRead:true});
  if(mode==='missing'){assert(!r.ok&&!r.mutated);continue;}
  assert(r.ok&&!r.mutated);assert.equal(r._ymccPrivateNativeRecord.status,'unavailable');assert(!JSON.stringify(r).includes('76561197960265770'));
 }
});
await test('native record channel rejects ambiguous game aliases and incompatible full GameID without changing inspection',async()=>{
 for(const mode of ['alias','short-gameid','overflow','type']){
  const f=inputReturnFixture();installNativeRecordIdentity(f);const overview=f.window.appStore.m_mapApps.get(2399932135);
  if(mode==='alias')f.window.appStore.m_mapApps.set(2399932135|0,{...overview});
  if(mode==='short-gameid')overview.gameid='2399932135';
  if(mode==='overflow')overview.gameid='18446744073709551616';
  if(mode==='type')overview.app_type=1;
  const r=await f.fn({...f.inputRequest,operation:'sleep.inspect',nativeRecordIdentityRead:true});assert(r.ok&&!r.mutated);assert.equal(r._ymccPrivateNativeRecord.status,'unavailable');
 }
});
await test('identity object or full game replacement during inspection cannot supply a private original identity',async()=>{
 for(const mode of ['identity','overview','full-id']){
  const f=inputReturnFixture();const id=installNativeRecordIdentity(f),old=f.window.ControllerStore.GetControllers;let changed=false;
  f.window.ControllerStore.GetControllers=()=>{if(!changed){changed=true;if(mode==='identity')installNativeRecordIdentity(f);else if(mode==='overview'){const v=f.window.appStore.m_mapApps.get(2399932135);f.window.appStore.m_mapApps.set(2399932135,{...v});}else id.m_ulSteamID=BigInt('76561197960265771');}return old();};
  const r=await f.fn({...f.inputRequest,operation:'sleep.inspect',nativeRecordIdentityRead:true});assert(r.ok&&!r.mutated);assert.equal(r._ymccPrivateNativeRecord.status,'unavailable');assert.equal(r._ymccPrivateNativeRecord.reason,mode==='full-id'?'native-record-ui-account-unavailable':'native-record-ui-identity-raced');
 }
});
await test('optional private flag cannot attach to writes, unrelated operations, or malformed types',async()=>{
 for(const operation of ['sleep.input-resume','sleep.reconcile','overlay.set','mouse.get']){
  const f=inputReturnFixture();installNativeRecordIdentity(f);const r=await f.fn({...f.inputRequest,operation,nativeRecordIdentityRead:true});assert(!r.ok&&!r.mutated);assert.equal(r.reason,'invalid-steam-native-record-read');assert.equal(r._ymccPrivateNativeRecord,undefined);assert.equal(f.stats.raises.length,0);
 }
 for(const flag of [null,1,'true',{},[]]){const f=inputReturnFixture();const r=await f.fn({...f.inputRequest,operation:'sleep.inspect',nativeRecordIdentityRead:flag});assert(!r.ok&&!r.mutated);assert.equal(r.reason,'invalid-steam-native-record-read');}
});
await test('input inspect captures native Steam focus and selected empty config without serial/path leakage or writes',async()=>{
 const f=inputReturnFixture({signed:true}),r=await f.fn({...f.inputRequest,operation:'sleep.inspect'});
 assert(r.ok&&!r.mutated);assert.equal(r.inputContext.focus.appid,413080);assert.equal(r.inputContext.focus.overlayAppid,0);assert.equal(r.inputContext.configQueries[0].urlKind,'empty-or-passthrough');assert.equal(f.stats.configReads[0].app,-1895035161);assert.equal(r.inputContext.gameInput,'not-tested');assert(!JSON.stringify(r).includes('NEVER_EXPORT'));assert(!JSON.stringify(r).includes('SECRET'));assert(!JSON.stringify(r).includes('S:'));assert.equal(f.stats.raises.length,0);
});
await test('guarded native return refocuses the original shortcut using exact 64bit GameID, not a launcher or config reset',async()=>{
 const f=inputReturnFixture({signed:true}),r=await f.fn(f.inputRequest);assert(r.ok&&r.mutated&&r.runtimeAccepted);assert.equal(r.reason,'steam-input-context-refocused');assert.equal(f.stats.raises.length,1);assert.equal(f.stats.raises[0],'10307630032478011392');assert.equal(f.stats.configReads.length,0);assert.equal(r.inputContext.focus.appid,2399932135);assert.equal(r.gameInput,'not-tested');assert.equal(r.healthVerified,false);assert.equal(f.stats.scopeRuns+f.stats.edits+f.stats.saves+f.stats.overlayWrites,0);
});
await test('native RETURN numeric codes are bounded diagnostic evidence, never input acceptance or a replay authority',async()=>{
 for(const code of [1,2,3]){const f=inputReturnFixture({nativeReturn:code,noReadback:true});const r=await f.fn(trackedOriginalRequest(f));assert.equal(r.nativeReturn.kind,'uint32');assert.equal(r.nativeReturn.code,code);assert.equal(r.nativeReturn.observed,true);assert.equal(r.nativeReturn.authority,'diagnostic-only-no-admission');assert(!r.ok&&!r.runtimeAccepted&&!r.healthVerified&&r.actionAcknowledged);assert.equal(r.nativeReturn.nativeMeaningVerified,false);assert.equal(r.gameInput,'not-tested');assert.equal(f.stats.raises.length,1);}
});
await test('native RETURN unknown values never leak objects, invoke their conversion, round64bit numbers or infer a numeric success',async()=>{
 const secret={get sensitive(){throw Error('object must not be inspected')},toJSON(){throw Error('object must not be serialized')}};
 for(const value of [undefined,null,secret,NaN,Infinity,-1,4294967296,2n,'2',true,false]){const f=inputReturnFixture({nativeReturn:value,noReadback:true});const r=await f.fn(trackedOriginalRequest(f));assert.equal(r.nativeReturn.code,null);assert.equal(r.nativeReturn.observed,typeof value==='boolean');assert(!r.ok&&!r.runtimeAccepted);assert.equal(f.stats.raises.length,1);assert(!JSON.stringify(r.nativeReturn).includes('sensitive'));}
});
await test('native Steam app return uses the real native GameID and already focused game is a no-op',async()=>{
 const f=inputReturnFixture({appid:945360}),r=await f.fn(f.inputRequest);assert(r.ok&&r.mutated);assert.equal(f.stats.raises[0],'945360');const again=await f.fn(f.inputRequest);assert(again.ok&&!again.mutated);assert.equal(f.stats.raises.length,1);
});
await test('input resume refuses ReadyToLaunch and remote-only Running even if original process survives',async()=>{
 for(const status of [11,0,undefined]){const f=inputReturnFixture();f.window.appStore.m_mapApps.get(2399932135).local_per_client_data.display_status=status;const r=await f.fn(f.inputRequest);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);}
});
function trackedOriginalRequest(f) {
  return {...f.inputRequest,originalTarget:{basis:'captured-original-tracker',appid:f.inputRequest.appids[0],pid:7320,created:'134361996917146698'}};
}
function readyToLaunch(f) {
  f.window.appStore.m_mapApps.get(f.inputRequest.appids[0]).local_per_client_data.display_status=11;
  f.window.SteamUIStore.m_runningAppIDs=[];
}
await test('captured native original tracker permits RETURN with ReadyToLaunch but NEVER fabricates Continue or list state',async()=>{
 const f=inputReturnFixture();readyToLaunch(f);const r=await f.fn(trackedOriginalRequest(f));
 assert(r.ok&&r.mutated&&r.runtimeAccepted&&!r.associationVerified&&!r.healthVerified);assert.equal(r.returnBasis,'captured-original-tracker');
 assert.equal(f.stats.raises.length,1);assert.equal(f.stats.raises[0],'10307630032478011392');assert.equal(r.after.overviews[0].localDisplayStatus,11);
 assert.equal(f.window.SteamUIStore.m_runningAppIDs.length,0);assert.equal(f.stats.scopeRuns+f.stats.edits+f.stats.saves+f.stats.overlayWrites,0);assert.equal(r.gameInput,'not-tested');
});
await test('tracked return authority must have exact target, nonzero native PID and canonical 64bit process birth',async()=>{
 for(const mode of ['absent','basis','appid','pid-zero','pid-fraction','pid-overflow','birth-zero','birth-number','birth-overflow','birth-leading-zero']){
  const f=inputReturnFixture();readyToLaunch(f);const req=trackedOriginalRequest(f),p=req.originalTarget;
  if(mode==='absent')delete req.originalTarget;if(mode==='basis')p.basis='ui-cache';if(mode==='appid')p.appid=945360;
  if(mode==='pid-zero')p.pid=0;if(mode==='pid-fraction')p.pid=1.5;if(mode==='pid-overflow')p.pid=0x100000000;
  if(mode==='birth-zero')p.created='0';if(mode==='birth-number')p.created=134361996917146698;
  if(mode==='birth-overflow')p.created='18446744073709551616';if(mode==='birth-leading-zero')p.created='0134361996917146698';
  const r=await f.fn(req);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);
 }
});
await test('tracked fallback never treats unknown local state or missing Running list as ReadyToLaunch authority',async()=>{
 for(const status of [0,undefined,null,4,1,999]){const f=inputReturnFixture();readyToLaunch(f);f.window.appStore.m_mapApps.get(2399932135).local_per_client_data.display_status=status;
  const r=await f.fn(trackedOriginalRequest(f));assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);}
});
await test('tracked original return still respects overlay, another game, empty controllers, editor and user menus',async()=>{
 for(const mode of ['overlay','other-game','no-controller','editor','menu','lock']){const f=inputReturnFixture();readyToLaunch(f);
  if(mode==='overlay')f.focus.overlay=2399932135;if(mode==='other-game')f.focus.appid=945360;if(mode==='no-controller')f.window.ControllerStore.GetControllers=()=>[];
  if(mode==='editor')f.s.m_nEditNumber=1;if(mode==='menu')f.window.SteamUIStore.GetFocusedWindowInstance=()=>({MenuStore:{GetOpenSideMenu:()=>1}});
  if(mode==='lock')f.window.SteamUIStore.GetShowingLockScreen=()=>true;
  const r=await f.fn(trackedOriginalRequest(f));assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);}
});
await test('tracked return cannot borrow a wrong GameID or a differently bound replacement overview during native return',async()=>{
 for(const mode of ['wrong-id','number-id','replacement']){const f=inputReturnFixture();readyToLaunch(f);const o=f.window.appStore.m_mapApps.get(2399932135);
  if(mode==='wrong-id')o.gameid='2399932135';if(mode==='number-id')o.gameid=10307630032478011392;
  if(mode==='replacement')f.steamClient.Apps.RaiseWindowForGame=id=>{f.stats.raises.push(id);f.focus.appid=2399932135;f.window.appStore.m_mapApps.set(2399932135,{...o,gameid:'2399932135'});};
  const r=await f.fn(trackedOriginalRequest(f));assert(!r.ok);assert.equal(f.stats.raises.length,mode==='replacement'?1:0);}
});
await test('genuine native overview replacement with the SAME exact target can restore Running during original return',async()=>{
 const f=inputReturnFixture();readyToLaunch(f);const o=f.window.appStore.m_mapApps.get(2399932135);
 f.steamClient.Apps.RaiseWindowForGame=id=>{f.stats.raises.push(id);f.focus.appid=2399932135;
  f.window.appStore.m_mapApps.set(2399932135,{...o,local_per_client_data:{display_status:4}});f.window.SteamUIStore.m_runningAppIDs=[2399932135];};
 const r=await f.fn(trackedOriginalRequest(f));assert(r.ok&&r.mutated&&r.runtimeAccepted&&r.associationVerified&&!r.healthVerified);
 assert.equal(r.after.overviews[0].localDisplayStatus,4);assert.equal(r.gameInput,'not-tested');assert.equal(f.stats.raises.length,1);assert.equal(f.stats.scopeRuns,0);
});
await test('tracked ReadyToLaunch focus readback is uncertain after account/device changes, never gameplay success',async()=>{
 for(const mode of ['accountDrift','deviceDrift','noReadback']){const f=inputReturnFixture({[mode]:true});readyToLaunch(f);const r=await f.fn(trackedOriginalRequest(f));assert(!r.ok&&r.mutated&&!r.healthVerified);assert.equal(f.stats.raises.length,1);}
});
function cachedOriginalWindowRequest(f,basis='current-association') {
 return {...f.inputRequest,originalWindowReturn:true,originalTarget:{basis,appid:f.inputRequest.appids[0],pid:7320,created:'134361996917146698'}};
}
await test('cached original Steam focus is not a no-op when native OS proof requests returning the original window',async()=>{
 const f=inputReturnFixture({focused:2399932135});const r=await f.fn(cachedOriginalWindowRequest(f));
 assert(r.ok&&r.mutated&&r.runtimeAccepted&&r.originalWindowReturn&&r.associationVerified&&!r.healthVerified);
 assert.equal(f.stats.raises.length,1);assert.equal(f.stats.raises[0],'10307630032478011392');assert.equal(r.inputContextBefore.focus.appid,2399932135);assert.equal(r.gameInput,'not-tested');
 const g=inputReturnFixture({focused:2399932135}),noop=await g.fn(g.inputRequest);assert(noop.ok&&!noop.mutated);assert.equal(g.stats.raises.length,0);
});
await test('cached-focus ReadyToLaunch return still requires exact original tracker and never invents Continue',async()=>{
 const f=inputReturnFixture({focused:2399932135});readyToLaunch(f);const r=await f.fn(cachedOriginalWindowRequest(f,'captured-original-tracker'));
 assert(r.ok&&r.mutated&&r.originalWindowReturn&&!r.associationVerified&&!r.healthVerified);assert.equal(r.after.overviews[0].localDisplayStatus,11);assert.equal(r.after.runningAppIDs.length,0);assert.equal(f.stats.scopeRuns,0);
});
await test('cached original window return cannot be authorized by a flag alone, wrong identity or a nonboolean value',async()=>{
 for(const mode of ['no-proof','wrong-basis','wrong-app','zero-pid','no-birth','string-flag']){const f=inputReturnFixture({focused:2399932135}),req=cachedOriginalWindowRequest(f),p=req.originalTarget;
  if(mode==='no-proof')delete req.originalTarget;if(mode==='wrong-basis')p.basis='cached-steam-focus';if(mode==='wrong-app')p.appid=945360;if(mode==='zero-pid')p.pid=0;if(mode==='no-birth')delete p.created;if(mode==='string-flag')req.originalWindowReturn='true';
  const r=await f.fn(req);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);}
});
await test('cached matching AppID no longer bypasses Overlay/editor/menu/lock/controller protection when a window return is requested',async()=>{
 for(const mode of ['overlay','editor','menu','lock','no-controller','other-game']){const f=inputReturnFixture({focused:2399932135});
  if(mode==='overlay')f.focus.overlay=2399932135;if(mode==='editor')f.s.m_nEditNumber=1;if(mode==='menu')f.window.SteamUIStore.GetFocusedWindowInstance=()=>({MenuStore:{GetOpenSideMenu:()=>1}});
  if(mode==='lock')f.window.SteamUIStore.GetShowingLockScreen=()=>true;if(mode==='no-controller')f.window.ControllerStore.GetControllers=()=>[];if(mode==='other-game')f.focus.appid=945360;
  const r=await f.fn(cachedOriginalWindowRequest(f));assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);}
});
await test('cached original native return does not make account/device drift or a missing exact GameID acceptable',async()=>{
 for(const mode of ['accountDrift','deviceDrift','gameid']){const f=inputReturnFixture({focused:2399932135,[mode]:true});if(mode==='gameid')f.window.appStore.m_mapApps.get(2399932135).gameid='2399932135';
  const r=await f.fn(cachedOriginalWindowRequest(f));assert(!r.ok);assert.equal(f.stats.raises.length,mode==='gameid'?0:1);assert(!r.healthVerified);}
});
await test('sleep repair never globally resumes Steam games or replaces its native overview/lifetime callback',async()=>{
 const block=sleepOperationSource();
 assert(!/SteamClient\.(?:User\.(?:ResumeSuspendedGames|PrepareForSystemSuspend)|Apps\.RegisterForAppOverviewChanges|GameSessions\.RegisterForAppLifetimeNotifications)\s*\(/.test(block));
});
await test('active overlay, another game and no Steam controller never receive an automatic focus override',async()=>{
 for(const mode of ['overlay','other-game','no-controller','unknown-overlay']){const f=inputReturnFixture();if(mode==='overlay')f.focus.overlay=2399932135;if(mode==='other-game')f.focus.appid=945360;if(mode==='no-controller')f.window.ControllerStore.GetControllers=()=>[];if(mode==='unknown-overlay')f.focus.overlay=undefined;const r=await f.fn(f.inputRequest);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);}
});
await test('dirty/preview/loading or unknown editor state blocks input return without changing user layouts',async()=>{
 for(const mode of ['dirty','preview','updating','unknown']){const f=inputReturnFixture();if(mode==='dirty')f.s.m_nEditNumber=1;if(mode==='preview')f.s.PreviewedConfiguration={};if(mode==='updating')f.s.IsUpdatingEditingConfiguration=true;if(mode==='unknown')delete f.s.m_nEditNumber;const r=await f.fn(f.inputRequest);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);assert.equal(f.stats.edits+f.stats.saves,0);}
});
await test('lock screen, standalone keyboard, overlay/VR windows, open side menu and unknown UI schema are respected',async()=>{
 for(const mode of ['lock','keyboard','vr','overlay','menu','unknown']){const f=inputReturnFixture();if(mode==='lock')f.window.SteamUIStore.GetShowingLockScreen=()=>true;if(mode==='keyboard')f.window.SteamUIStore.WindowStore.BHasStandaloneKeyboard=()=>true;if(mode==='vr')f.window.SteamUIStore.GetFocusedWindowInstance=()=>({IsAnyVRWindow:()=>true});if(mode==='overlay')f.window.SteamUIStore.GetFocusedWindowInstance=()=>({IsGamepadUIOverlayWindow:()=>true});if(mode==='menu')f.window.SteamUIStore.GetFocusedWindowInstance=()=>({MenuStore:{GetOpenSideMenu:()=>1}});if(mode==='unknown')delete f.window.SteamUIStore.GetShowingLockScreen;const r=await f.fn(f.inputRequest);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);}
});
await test('mismatched, rounded Number, overflow or malformed GameIDs cannot refocus another game',async()=>{
 for(const gameid of ['10307630032478011393','10307630032494788608','18446744073709551616',10307630032478011392,'945360','-1','1e20']){const f=inputReturnFixture({gameid}),r=await f.fn(f.inputRequest);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);}
});
await test('focus readback/account drift/device drift after a native return are uncertain, never actual gameplay success',async()=>{
 for(const mode of ['noReadback','accountDrift','deviceDrift']){const f=inputReturnFixture({[mode]:true}),r=await f.fn(f.inputRequest);assert(!r.ok&&r.mutated);assert.equal(f.stats.raises.length,1);assert(!r.healthVerified);assert(!f.window.__ymccSteamLiveBusy);}
});
await test('sleep native input return never waits on a UI-cache-only focus readback before OS original-PID postflight',async()=>{
 const block=sleepOperationSource(),start=block.indexOf("if(request.operation==='sleep.input-resume')"),end=block.indexOf("if(request.operation==='sleep.reconcile')",start);
 assert(start>=0&&end>start);assert(!/await waitFor\(/.test(block.slice(start,end)));
});
await test('sleep inspect publishes positive read-only interaction guards without registering listeners or touching windows',async()=>{
 const f=inputReturnFixture(),r=await f.fn({...f.inputRequest,operation:'sleep.inspect'});
 assert(r.ok&&!r.mutated&&r.inputContext.interactive.available&&r.inputContext.interactive.idle);
 assert.equal(r.inputContext.interactive.lockScreen,false);assert.equal(r.inputContext.interactive.menuOpen,0);assert.equal(f.stats.raises.length,0);
});
await test('missing/throwing or active native UI guards never publish positive PID-window handoff authority',async()=>{
 for(const mode of ['lock','keyboard','vr','overlay','config','menu','suppressed','menu-unknown','lock-unknown','missing','throwing']){
  const f=inputReturnFixture();
  if(mode==='lock')f.window.SteamUIStore.GetShowingLockScreen=()=>true;if(mode==='keyboard')f.window.SteamUIStore.WindowStore.BHasStandaloneKeyboard=()=>true;
  if(mode==='vr')f.setActiveWindow({...f.active,IsAnyVRWindow:()=>true});
  if(mode==='overlay')f.setActiveWindow({...f.active,IsGamepadUIOverlayWindow:()=>true});
  if(mode==='config')f.setActiveWindow({...f.active,IsControllerConfiguratorWindow:()=>true});
  if(mode==='menu')f.setActiveWindow({...f.active,MenuStore:{GetOpenSideMenu:()=>1}});
  if(mode==='suppressed')f.setActiveWindow({...f.active,MenuStore:{GetOpenSideMenu:()=>0,m_cSuppressRequests:1}});
  if(mode==='menu-unknown')f.setActiveWindow({...f.active,MenuStore:{}});
  if(mode==='lock-unknown')f.window.SteamUIStore.GetShowingLockScreen=()=>undefined;
  if(mode==='missing')delete f.window.SteamUIStore.m_WindowStore.m_mapDesiredWindowInstances;
  if(mode==='throwing')Object.defineProperty(f.active,'BrowserWindow',{get(){throw Error('unknown-ui')}});
  const r=await f.fn({...f.inputRequest,operation:'sleep.inspect'});assert(r.ok&&!r.mutated&&!r.inputContext.interactive.idle);assert.equal(f.stats.raises.length,0);
 }
});
await test('native original PID proof preserves an uncertain fresh UI-cache receipt instead of throwing away after',async()=>{
 const f=inputReturnFixture({noReadback:true}),req={...f.inputRequest,originalTarget:{basis:'current-association',appid:2399932135,pid:4284,created:'134362044485066103'}};
 const r=await f.fn(req);assert(!r.ok&&!r.runtimeAccepted&&r.mutated&&r.actionAcknowledged&&r.verificationPending);
 assert.equal(r.reason,'steam-input-ui-focus-readback-pending');assert.equal(r.uiFocusMatched,false);assert.equal(r.uiFocusReadback,'auxiliary-cache-native-pid-postflight-required');
 assert.equal(r.after.overviews[0].localDisplayStatus,4);assert.equal(r.inputContext.focus.appid,413080);assert.equal(f.stats.raises.length,1);assert(!r.healthVerified);
});
await test('ReadyToLaunch tracked PID return can await UI cache but never create Running, Continue or list state',async()=>{
 const f=inputReturnFixture({noReadback:true});readyToLaunch(f);const r=await f.fn(trackedOriginalRequest(f));
 assert(!r.ok&&r.actionAcknowledged&&r.verificationPending&&!r.associationVerified);assert.equal(r.after.overviews[0].localDisplayStatus,11);
 assert.equal(f.window.SteamUIStore.m_runningAppIDs.length,0);assert.equal(f.stats.raises.length,1);assert.equal(f.stats.scopeRuns,0);
});
await test('bare CDP input return without original PID proof cannot acquire pending authority from a stale UI cache',async()=>{
 const f=inputReturnFixture({noReadback:true}),r=await f.fn(f.inputRequest);
 assert(!r.ok&&r.actionAcknowledged&&!r.verificationPending);assert.equal(r.reason,'steam-input-context-not-confirmed');assert(r.after&&r.inputContext);assert.equal(f.stats.raises.length,1);
});
await test('post-RETURN overlay, editor, other game or controller drift cannot be excused as UI-cache latency',async()=>{
 for(const mode of ['overlay','editor','other-game','controller']){
  const f=inputReturnFixture({noReadback:true});const original=f.steamClient.Apps.RaiseWindowForGame;
  f.steamClient.Apps.RaiseWindowForGame=gameid=>{original(gameid);if(mode==='overlay')f.focus.overlay=2399932135;if(mode==='editor')f.s.m_nEditNumber=1;if(mode==='other-game')f.focus.appid=945360;if(mode==='controller')f.window.ControllerStore.GetControllers=()=>[];};
  const r=await f.fn({...f.inputRequest,originalTarget:{basis:'current-association',appid:2399932135,pid:4284,created:'134362044485066103'}});
  assert(!r.ok&&!r.verificationPending&&r.mutated);assert.equal(f.stats.raises.length,1);assert(!r.healthVerified);
 }
});
await test('lock screen, menu or configuration window becoming active AFTER RETURN vetoes pending observation',async()=>{
 for(const mode of ['lock','menu','config']){
  const f=inputReturnFixture({noReadback:true}),original=f.steamClient.Apps.RaiseWindowForGame;
  f.steamClient.Apps.RaiseWindowForGame=gameid=>{original(gameid);if(mode==='lock')f.window.SteamUIStore.GetShowingLockScreen=()=>true;
   if(mode==='menu')f.window.SteamUIStore.GetFocusedWindowInstance=()=>({MenuStore:{GetOpenSideMenu:()=>1}});
   if(mode==='config')f.window.SteamUIStore.GetFocusedWindowInstance=()=>({IsControllerConfiguratorWindow:()=>true});};
  const r=await f.fn(trackedOriginalRequest(f));assert(!r.ok&&!r.verificationPending&&r.mutated);assert.equal(r.reason,'steam-interactive-ui-active');assert.equal(f.stats.raises.length,1);
 }
});
await test('settled native raw return survives a subsequent interactive veto without acknowledging recovery',async()=>{
 for(const code of [1,2,3]){
  const f=inputReturnFixture({noReadback:true});
  f.steamClient.Apps.RaiseWindowForGame=gameid=>{f.stats.raises.push(gameid);f.window.SteamUIStore.GetShowingLockScreen=()=>true;return code;};
  const r=await f.fn(trackedOriginalRequest(f));
  assert.equal(r.reason,'steam-interactive-ui-active');assert(r.mutated&&!r.ok&&!r.runtimeAccepted&&!r.actionAcknowledged&&!r.verificationPending);
  assert.equal(r.nativeReturn?.code,code);assert.equal(r.nativeReturn?.authority,'diagnostic-only-no-admission');
  assert.equal(r.nativeReturn?.gameInputVerified,false);assert.equal(f.stats.raises.length,1);
 }
});
await test('rejected native call has no invented raw return and account veto retains only bounded settled evidence',async()=>{
 for(const mode of ['rejected','account','unsupported']){
  const f=inputReturnFixture({noReadback:true});
  f.steamClient.Apps.RaiseWindowForGame=gameid=>{f.stats.raises.push(gameid);
   if(mode==='rejected')return Promise.reject(new Error('return-rejected'));
   if(mode==='account')f.settings.m_CMInterface.steamid.GetAccountID=()=>43;
   else f.window.SteamUIStore.GetShowingLockScreen=()=>true;
   return mode==='unsupported'?{sensitive:'NEVER_EXPORT_NATIVE_RETURN'}:3;};
  const r=await f.fn(trackedOriginalRequest(f));assert(!r.ok&&!r.actionAcknowledged&&!r.verificationPending);assert.equal(f.stats.raises.length,1);
  if(mode==='rejected')assert.equal(r.nativeReturn,undefined);
  else {assert.equal(r.nativeReturn?.code,mode==='account'?3:null);assert(!JSON.stringify(r).includes('NEVER_EXPORT_NATIVE_RETURN'));}
 }
});
await test('account drift and RETURN rejection are terminal, never pending or action replay',async()=>{
 for(const mode of ['account','rejected']){
  const f=inputReturnFixture({noReadback:true}),original=f.steamClient.Apps.RaiseWindowForGame;
  f.steamClient.Apps.RaiseWindowForGame=gameid=>{original(gameid);if(mode==='account')f.settings.m_CMInterface.steamid.GetAccountID=()=>43;else return Promise.reject(new Error('return-rejected'));};
  const r=await f.fn(trackedOriginalRequest(f));assert(!r.ok&&!r.verificationPending&&r.mutated&&!r.actionAcknowledged);assert.equal(f.stats.raises.length,1);
 }
});
await test('bounded native config read timeout preserves independent association diagnostics',async()=>{
 const f=inputReturnFixture();f.steamClient.Input.GetConfigForAppAndController=()=>new Promise(()=>{});const r=await f.fn({...f.inputRequest,operation:'sleep.inspect'});assert(r.ok&&!r.mutated);assert.equal(r.inputContext.configQueries[0].status,'timeout');assert.equal(f.stats.raises.length,0);
});
await test('shortcut 32bit AppID, unknown app type and an actively open configurator cannot authorize native return',async()=>{
 for(const mode of ['short-id','type-missing','native-as-shortcut','editing']){const f=inputReturnFixture();const overview=f.window.appStore.m_mapApps.get(2399932135);if(mode==='short-id')overview.gameid='2399932135';if(mode==='type-missing')delete overview.app_type;if(mode==='native-as-shortcut'){overview.app_type=1;}if(mode==='editing')f.s.EditingConfigurationAppId=945360;const r=await f.fn(f.inputRequest);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);}
});
await test('real Valve idle configurator has undefined AppId; absent getter or non-idle config remains blocked',async()=>{
 const f=inputReturnFixture();f.s.EditingConfigurationAppId=undefined;f.s.EditedConfiguration=undefined;const r=await f.fn(f.inputRequest);assert(r.ok&&r.mutated);assert.equal(f.stats.raises.length,1);
 for(const mode of ['getter-missing','config-without-appid']){const g=inputReturnFixture();g.s.EditingConfigurationAppId=undefined;g.s.EditedConfiguration=undefined;if(mode==='getter-missing')delete g.s.EditingConfigurationAppId;else g.s.EditedConfiguration={};const denied=await g.fn(g.inputRequest);assert(!denied.ok&&!denied.mutated);assert.equal(g.stats.raises.length,0);}
});
await test('unknown boolean lock/keyboard state and standalone configurator window never authorize game focus',async()=>{
 for(const mode of ['lock-unknown','keyboard-unknown','configurator']){const f=inputReturnFixture();if(mode==='lock-unknown')f.window.SteamUIStore.GetShowingLockScreen=()=>undefined;if(mode==='keyboard-unknown')f.window.SteamUIStore.WindowStore.BHasStandaloneKeyboard=()=>undefined;if(mode==='configurator')f.window.SteamUIStore.GetFocusedWindowInstance=()=>({IsControllerConfiguratorWindow:()=>true});const denied=await f.fn(f.inputRequest);assert(!denied.ok&&!denied.mutated);assert.equal(f.stats.raises.length,0);}
});
await test('source has one exact native return call and never releases forced configurator focus or rewrites selected config',async()=>{
 const block=sleepOperationSource();assert.equal((block.match(/SteamClient\.Apps\.RaiseWindowForGame\(gameid\)/g)||[]).length,1);assert(!/SteamClient\.Input\.(?:ForceConfiguratorFocus|SetSelectedConfigForApp|ResetControllerBindings)\(/.test(block));
});

await test('a clean cached original-game config is not mistaken for a visible editor, but user editor remains protected',async()=>{
 const f=inputReturnFixture();f.s.EditingConfigurationAppId=2399932135;const r=await f.fn(f.inputRequest);
 assert(r.ok&&r.mutated);assert.equal(f.stats.raises.length,1);assert.equal(f.stats.edits+f.stats.saves,0);
 for(const mode of ['visible','dirty','other-game']){const g=inputReturnFixture();g.s.EditingConfigurationAppId=2399932135;
  if(mode==='visible')g.window.SteamUIStore.GetFocusedWindowInstance=()=>({IsControllerConfiguratorWindow:()=>true});
  if(mode==='dirty')g.s.m_nEditNumber=1;if(mode==='other-game')g.s.EditingConfigurationAppId=945360;
  const denied=await g.fn(g.inputRequest);assert(!denied.ok&&!denied.mutated);assert.equal(g.stats.raises.length,0);}
});

await test('cached original focus with an empty Steam controller list is not an accepted input resume',async()=>{
 const f=inputReturnFixture();f.window.FocusedAppWindowStore.GetFocusedAppID=()=>2399932135;
 f.window.ControllerStore.GetControllers=()=>[];const r=await f.fn(f.inputRequest);
 assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-controller-not-connected');assert.equal(f.stats.raises.length,0);
});

await test('uninitialized Steam controller list never falls back to a generic device',async()=>{const f=fixture({controllers:null});const r=await f.fn(f.request);assert.equal(r.reason,'live-controller-not-connected');assert.equal(f.stats.edits,0);});
await test('machine-specific paths/account/controller index/type/modeid never hardcoded',async()=>{
  for(const [index,type,account,path,modeid] of [
    [0,2,17,'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Steam Controller Configs\\17\\config\\413080\\controller_neptune.vdf',25],
    [3,44,1234567890,'E:\\SteamLibrary\\steamapps\\common\\Steam Controller Configs\\1234567890\\config\\413080\\controller_neptune.vdf',901],
    [8,69,7654321,'F:\\渚挎惡Steam\\steamapps\\common\\Steam Controller Configs\\7654321\\config\\413080\\controller_neptune.vdf',6]]) {
    const f=fixture({controllerIndex:index,controllerNumericType:type,account,path,modeid});const r=await f.fn(f.request);assert(r.ok);assert.equal(r.controllerIndex,index);assert.equal(f.stats.edits,1);assert.equal(f.stats.saves,1);
  }
});
await test('SteamDeck request never changes generic controller even when its percentage matches',async()=>{
  const f=fixture({controllers:[{eControllerType:30,nControllerIndex:0}]});const r=await f.fn(f.request);assert.equal(r.reason,'live-controller-not-connected');assert.equal(f.stats.edits,0);assert.equal(f.stats.saves,0);
});
await test('controller toast uses one live boolean only, never sound, overlay or a mixed batch',async()=>{
  const f=fixture(),key='controllerconnect_notification_toast',s=f.settings.clientSettings;
  s[key]=true;s.controllerconnect_notification_sound=true;
  const set=(value,extra={},account=42)=>f.fn({operation:'settings.set',account,values:{[key]:value,...extra}});
  for(const attempt of [()=>set(0),()=>set(false,{enable_overlay:true}),()=>set(false,{},43)]){
    assert(!(await attempt()).ok);assert.equal(f.stats.overlayWrites,0);
  }
  for(const enabled of [false,false,true]){
    const r=await set(enabled);assert(r.ok&&r.runtimeAccepted&&r.via==='live');assert.equal(r.values[key],enabled);
    assert.equal(s[key],enabled);assert.equal(s.controllerconnect_notification_sound,true);assert.equal(s.enable_overlay,false);
  }
  assert.equal(f.stats.overlayWrites,2);
});
await test('unified client batch applies monitor and overlay together through Steam wrappers',async()=>{
  const f=fixture();const values={enable_overlay:true,overlay_fps_counter_corner:5,overlay_fps_counter_detail_level:4,overlay_fps_counter_scale_factor:1.4,overlay_fps_counter_saturation_factor:0,overlay_fps_counter_bgopacity:.7};
  const result=await f.fn({operation:'settings.set',account:42,values});assert(result.ok);assert.deepEqual(JSON.parse(JSON.stringify(result.values)),values);assert.equal(f.stats.overlayWrites,6);assert.equal(f.stats.edits,0);
  const read=await f.fn({operation:'settings.get',account:42,keys:Object.keys(values)});assert(read.ok);assert.deepEqual(JSON.parse(JSON.stringify(read.values)),values);
});
await test('unified settings preflights every field before mutating any field',async()=>{
  for(const invalid of [{bad_key:1},{overlay_fps_counter_corner:7},{overlay_fps_counter_scale_factor:1.5},{overlay_fps_counter_bgopacity:-.1},{overlay_fps_counter_saturation_factor:.35},{enable_overlay:1},{overlay_fps_counter_detail_level:0}]){
    const f=fixture();const result=await f.fn({operation:'settings.set',account:42,values:{enable_overlay:true,...invalid}});assert(!result.ok);assert.equal(f.stats.overlayWrites,0);assert(!result.mutated);
  }
});
await test('unified settings read/noop/account drift never mutate Steam',async()=>{
  const f=fixture();assert((await f.fn({operation:'settings.get',account:42,keys:['overlay_fps_counter_corner']})).ok);
  assert((await f.fn({operation:'settings.set',account:42,values:{enable_overlay:false}})).ok);assert.equal(f.stats.overlayWrites,0);
  assert.equal((await f.fn({operation:'settings.set',account:43,values:{enable_overlay:true}})).reason,'steam-account-changed');assert.equal(f.stats.overlayWrites,0);
});

await test('sleep inspection separates protected Steam window kinds without mutating or treating cache as OS foreground',async()=>{
 for(const [name,method] of [['vr','IsAnyVRWindow'],['gamepadOverlay','IsGamepadUIOverlayWindow'],['desktopOverlay','IsDesktopOverlayWindow'],['controllerConfigurator','IsControllerConfiguratorWindow']]){
  const active={IsAnyVRWindow:()=>false,IsGamepadUIOverlayWindow:()=>false,IsDesktopOverlayWindow:()=>false,IsControllerConfiguratorWindow:()=>false};active[method]=()=>true;
  const f=inputReturnFixture({activeWindow:active}),r=await f.fn({...f.inputRequest,operation:'sleep.inspect'}),i=r.inputContext.interactive;
  assert(r.ok&&!r.mutated&&i.available&&!i.idle&&i.overlayOrVrWindow&&i.windowInstanceObserved&&i.windowKindProbesComplete);
  assert.equal(i.focusEvidence,'steam-ui-window-instance-cache-not-os-foreground');for(const key of ['vr','gamepadOverlay','desktopOverlay','controllerConfigurator'])assert.equal(i.windowKinds[key],key===name);
  assert.equal(f.stats.raises.length,0);
 }
});
await test('sleep window-kind diagnostics distinguish missing methods from false and never skip a positive protected kind',async()=>{
 const f=inputReturnFixture({activeWindow:{IsControllerConfiguratorWindow:()=>true}}),r=await f.fn({...f.inputRequest,operation:'sleep.inspect'}),i=r.inputContext.interactive;
 assert(!i.available&&!i.idle&&!i.windowKindProbesComplete);assert.equal(i.windowKinds.controllerConfigurator,true);assert.equal(i.windowKinds.vr,null);assert.equal(f.stats.raises.length,0);
 const absent=inputReturnFixture();absent.window.SteamUIStore.m_WindowStore.m_mapDesiredWindowInstances.clear();
 const none=await absent.fn({...absent.inputRequest,operation:'sleep.inspect'});assert(!none.inputContext.interactive.available&&!none.inputContext.interactive.idle);assert.equal(none.inputContext.interactive.reason,'steam-passive-window-cache-no-match');
});
await test('nonboolean Steam window-kind results stay unknown and never authorize a RETURN',async()=>{
 for(const value of [undefined,1,'false']){
  const active={IsAnyVRWindow:()=>false,IsGamepadUIOverlayWindow:()=>false,IsDesktopOverlayWindow:()=>value,IsControllerConfiguratorWindow:()=>false};
  const f=inputReturnFixture({activeWindow:active}),r=await f.fn({...f.inputRequest,operation:'sleep.inspect'});
  assert(r.ok&&!r.mutated&&!r.inputContext.interactive.available&&!r.inputContext.interactive.idle);assert.equal(r.inputContext.interactive.windowKinds.desktopOverlay,null);
  const denied=await f.fn(f.inputRequest);assert(!denied.ok&&!denied.mutated);assert.equal(f.stats.raises.length,0);
 }
});

function capturedLocalRunningRequest(f){return {...f.inputRequest,originalTarget:{basis:'captured-original-local-running',appid:f.inputRequest.appids[0],pid:7320,created:'134361996917146698'}};}
await test('captured exact local Running4/Launching1 can RETURN despite missing UI list, without changing membership or claiming association',async()=>{
 for(const status of [4,1]){const f=inputReturnFixture();f.window.appStore.m_mapApps.get(2399932135).local_per_client_data.display_status=status;f.window.SteamUIStore.m_runningAppIDs=[];
  const r=await f.fn(capturedLocalRunningRequest(f));assert(r.ok&&r.mutated&&r.actionAcknowledged&&!r.associationVerified&&!r.healthVerified);assert.equal(r.returnBasis,'captured-original-local-running');assert.equal(r.after.overviews[0].localDisplayStatus,status);assert.equal(r.after.runningAppIDs.length,0);assert.equal(f.stats.raises.length,1);assert.equal(f.stats.scopeRuns,0);
 }
});
await test('missing-list primary authority cannot be borrowed from unbound/current association credentials or non-running/remote states',async()=>{
 for(const mode of ['bare','wrong-basis','bad-pid','bad-birth','ready11','remote','bad-gameid']){const f=inputReturnFixture();f.window.SteamUIStore.m_runningAppIDs=[];let req=capturedLocalRunningRequest(f);
  if(mode==='bare')delete req.originalTarget;if(mode==='wrong-basis')req.originalTarget.basis='current-association';if(mode==='bad-pid')req.originalTarget.pid=0;if(mode==='bad-birth')req.originalTarget.created='0';
  if(mode==='ready11')f.window.appStore.m_mapApps.get(2399932135).local_per_client_data.display_status=11;
  if(mode==='remote'){const o=f.window.appStore.m_mapApps.get(2399932135);o.local_per_client_data.display_status=11;o.selected_per_client_data={display_status:4};}
  if(mode==='bad-gameid')f.window.appStore.m_mapApps.get(2399932135).gameid='10307630032478011393';
  const r=await f.fn(req);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);
 }
});
await test('local-running independent RETURN retains cached-focus pending with unchanged target and never fabricates secondary success',async()=>{
 const f=inputReturnFixture({noReadback:true});f.window.SteamUIStore.m_runningAppIDs=[];const r=await f.fn(capturedLocalRunningRequest(f));
 assert(!r.ok&&r.mutated&&r.actionAcknowledged&&r.verificationPending&&!r.associationVerified&&!r.healthVerified);assert.equal(f.stats.raises.length,1);assert.equal(r.after.runningAppIDs.length,0);
});

function earlyWindowRequest(f){return {...f.inputRequest,originalWindowReturn:true,preControllerOriginalWindow:true,originalTarget:{basis:'current-association',appid:f.inputRequest.appids[0],pid:7320,created:'134361996917146698'}};}
await test('current Running original-window preparation can precede controller enumeration without claiming input or changing list/status',async()=>{
 for(const focus of [413080,2399932135]){const f=inputReturnFixture({controllers:[],focused:focus}),r=await f.fn(earlyWindowRequest(f));
  assert(!r.ok&&r.mutated&&r.actionAcknowledged&&r.verificationPending&&r.windowPreparation&&r.controllerReconnectPending&&!r.runtimeAccepted&&!r.healthVerified);
  assert.equal(r.reason,'steam-original-window-prepared-input-unverified');assert.equal(f.stats.raises.length,1);assert.equal(f.stats.scopeRuns,0);assert.equal(f.stats.configReads.length,0);
  assert.equal(r.after.overviews[0].localDisplayStatus,4);assert(r.associationVerified);
 }
});
await test('empty-controller window exception requires exact internal original credential, Running4 membership and explicit window return',async()=>{
 for(const mode of ['bare','bad-pid','bad-birth','wrong-basis','no-window','launch1','ready11','missing-list','invalid-list','wrong-type','bad-gameid','menu']){
  const f=inputReturnFixture({controllers:[]});let req=earlyWindowRequest(f);
  if(mode==='bare')delete req.originalTarget;if(mode==='bad-pid')req.originalTarget.pid=0;if(mode==='bad-birth')req.originalTarget.created='0';if(mode==='wrong-basis')req.originalTarget.basis='captured-original-tracker';if(mode==='no-window')delete req.originalWindowReturn;
  if(mode==='launch1')f.window.appStore.m_mapApps.get(2399932135).local_per_client_data.display_status=1;if(mode==='ready11')f.window.appStore.m_mapApps.get(2399932135).local_per_client_data.display_status=11;
  if(mode==='missing-list')f.window.SteamUIStore.m_runningAppIDs=[];if(mode==='invalid-list')f.window.ControllerStore.GetControllers=()=>undefined;if(mode==='wrong-type')req.preControllerOriginalWindow='true';
  if(mode==='bad-gameid')f.window.appStore.m_mapApps.get(2399932135).gameid='10307630032478011393';if(mode==='menu')f.window.SteamUIStore.GetFocusedWindowInstance=()=>({IsAnyVRWindow:()=>false,IsGamepadUIOverlayWindow:()=>false,IsDesktopOverlayWindow:()=>false,IsControllerConfiguratorWindow:()=>false,MenuStore:{GetOpenSideMenu:()=>1}});
  const r=await f.fn(req);assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);
 }
});
await test('controller arrival during early window call is observed without a second action or an accepted input ACK',async()=>{
 const f=inputReturnFixture({controllers:[]});f.steamClient.Apps.RaiseWindowForGame=gameid=>{f.stats.raises.push(gameid);f.focus.appid=2399932135;f.window.ControllerStore.GetControllers=()=>[{eControllerType:2,nControllerIndex:9}];};
 const r=await f.fn(earlyWindowRequest(f));assert(!r.ok&&r.mutated&&r.windowPreparation&&r.verificationPending&&!r.controllerReconnectPending&&!r.runtimeAccepted);assert.equal(f.stats.raises.length,1);
});

await test('early window preparation rechecks real Running4 immediately before the action after async input snapshots',async()=>{
 for(const status of [1,11]){const f=inputReturnFixture({controllers:[]});let reads=0;f.window.FocusedAppWindowStore.GetFocusedAppID=()=>{if(++reads===2)f.window.appStore.m_mapApps.get(2399932135).local_per_client_data.display_status=status;return f.focus.appid;};
  const r=await f.fn(earlyWindowRequest(f));assert(!r.ok&&!r.mutated);assert.equal(f.stats.raises.length,0);
 }
});
await test('sleep account capture reads the actual UI account independently of corrupt registry account, without any writes',async()=>{
 const f=fixture(),r=await f.fn({operation:'sleep.session.inspect',account:99});assert(r.ok&&!r.mutated);assert.equal(r.observedAccount,42);assert.equal(r.source,'verified-steam-ui-account-read');
 assert.deepEqual(f.stats,{edits:0,saves:0,overlayWrites:0,loads:0});assert(!f.window.__ymccSteamLiveBusy);
});
await test('sleep account capture rejects zero, negative, fractional, out-of-range and missing IDs without writes',async()=>{
 for(const value of [0,-1,1.5,0x100000000,NaN,'42']){const f=fixture();f.settings.m_CMInterface.steamid.GetAccountID=()=>value;const r=await f.fn({operation:'sleep.session.inspect'});assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-session-starting');assert.equal(f.stats.overlayWrites,0);}
 const f=fixture();delete f.settings.m_CMInterface.steamid;const r=await f.fn({operation:'sleep.session.inspect'});assert(!r.ok&&!r.mutated&&r.reason==='live-api-unavailable');
});
await test('sleep account capture refuses account drift and UI steamid replacement during the same read',async()=>{
 for(const swap of [false,true]){const f=fixture();let reads=0;f.settings.m_CMInterface.steamid.GetAccountID=()=>{if(swap)f.settings.m_CMInterface.steamid={GetAccountID:()=>42};return ++reads===1?42:43;};
 const r=await f.fn({operation:'sleep.session.inspect'});assert(!r.ok&&!r.mutated&&r.reason==='steam-session-changed');assert.equal(f.stats.edits,0);}
});
await test('sleep account capture supports uint32 upper bound and remains serialized with existing operations',async()=>{
 const f=fixture();f.settings.m_CMInterface.steamid.GetAccountID=()=>0xffffffff;const r=await f.fn({operation:'sleep.session.inspect'});assert(r.ok&&!r.mutated&&r.observedAccount===0xffffffff);
 f.window.__ymccSteamLiveBusy='other-owner';const busy=await f.fn({operation:'sleep.session.inspect'});assert(!busy.ok&&!busy.mutated&&busy.reason==='live-busy');assert.equal(f.stats.loads,0);
});
await test('Decky interrupted v4 import is scoped to the owned document and rechecked before final cleanup',async()=>{
 const key='http://localhost:1337/frontend/index.js?v=v4.0.0',build='a'.repeat(64),runId='b'.repeat(32);
 for(const variant of ['interrupted','late-loader','late-boot','late-bridge','late-account','fresh','no-history','success','foreign','revoked','bad-version','backend','not-cleanup','changed-build']){
  let calls=0,now=6200;
  const timers=[];
  const entry={name:key,initiatorType:'script',responseStatus:0,responseEnd:1000};
  const f=fixture({globals:{performance:{now:()=>now,getEntriesByName:(name,kind)=>name===key&&kind==='resource'&&variant!=='no-history'?[entry]:[]},
    setTimeout:(cb,n)=>{if(n===0)timers.push(cb);return 1},clearTimeout:()=>{},console:{info(){}}}});
  const w=f.window;w.top=w;w.location={origin:'https://steamloopback.host'};w.deckyHasLoaded=true;
  const bridge=w.__YMCC_DECKY_MIRROR__={runId,frontendBuildId:build,loaderVersion:'v4.0.0',recoverFrontend:true};
  const boot=w.__YMCC_DECKY_FRONTEND_BOOT__={stamp:runId+':'+build,dispatched:false,phase:'waiting-loader'};
  f.steamClient.UI={GetUIMode:async()=>4};f.steamClient.Browser={RestartJSContext:()=>{calls++}};
  if(variant==='fresh')now=5999;
  if(variant==='success')entry.responseStatus=200;
  if(variant==='foreign')boot.stamp='different';
  if(variant==='revoked')bridge.revoked=true;
  if(variant==='bad-version')bridge.loaderVersion='v3.3.1';
  if(variant==='backend')w.DeckyBackend={};
  const mode=await f.fn({operation:'ui.mode.get'});
  const allow=['interrupted','not-cleanup','changed-build'].includes(variant)||variant.startsWith('late-');
  assert.equal(mode.deckyInterruptedBuild,allow?build:undefined,variant);
  assert.equal(mode.deckyFrontendLoaded,true);assert.equal(mode.deckyBackendProbeGap,'loader-not-present');
  const request={operation:'decky.cleanupConnection',expectedFrontendBuild:null,installedFrontendBuild:build,loaderVersion:'v4.0.0',
    expectedAccount:42,expectedModeEpoch:'doc:1',cleanupAuthorized:true,interruptedDeckyImport:true};
  assert.equal(w.__YMCC_DECKY_ACCOUNT_WATCH__.read(42),true);
  w.__ymccSteamUiModeWatch={mode:'bigpicture',lastRaw:4,id:'doc',entries:1};
  if(variant==='not-cleanup')request.operation='decky.repairConnection';
  if(variant==='changed-build')request.installedFrontendBuild='c'.repeat(64);
  const dispatch=await f.fn(request);
  assert.equal(dispatch.ok,variant==='interrupted'||variant.startsWith('late-'),variant);
  if(variant==='late-loader')w.DeckyPluginLoader={};
  if(variant==='late-boot')w.__YMCC_DECKY_FRONTEND_BOOT__={...boot};
  if(variant==='late-bridge')w.__YMCC_DECKY_MIRROR__={...bridge};
  if(variant==='late-account')f.settings.m_CMInterface.steamid.GetAccountID=()=>43;
  for(const cb of timers){cb();cb();}
  assert.equal(calls,variant==='interrupted'?1:0,variant);
 }
});
await test('Decky official backend state is diagnostic only and reuses one socket property read',async()=>{
 const header=fs.readFileSync('native/steam_live_script.h','utf8');
 const scripts={source};
 for(const [key,declaration,next] of [['embedded-full','kScript','kUiModeScript'],['embedded-mode','kUiModeScript','kLightGamepadScript']]){
  const start=header.indexOf('inline constexpr const char '+declaration),end=header.indexOf('inline constexpr const char '+next,start+1);
  assert(start>=0&&end>start);scripts[key]=[...header.slice(start,end).matchAll(/R"YMSTEAM\(([\s\S]*?)\)YMSTEAM"/g)].map(m=>m[1]).join('');assert(scripts[key]);
 }
 for(const [scriptName,script] of Object.entries(scripts)){
  const f=fixture({source:script});f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};f.steamClient.UI={GetUIMode:async()=>4};
  const hooks={qamBrowserViewPatch:{hasUnpatched:false},tabs:[{id:999}]};
  let versionReads=0;
  f.window.__TABS_HOOK_INSTANCE=hooks;f.window.DeckyPluginLoader={tabsHook:hooks,deckyState:{publicState:()=>{versionReads++;return {versionInfo:{current:'v3.3.1'}};}}};
  f.window.__YMCC_DECKY_FRONTEND__={active:true,connectionReady:true,connectionVerified:true,qamReady:true};
  let reads=0,code=0;const ws={get readyState(){reads++;return code;}};f.window.DeckyBackend={ws};
  for(const [state,label] of [[0,'socket-connecting'],[1,'socket-open'],[2,'socket-closing'],[3,'socket-closed'],[4,'socket-unavailable'],[-1,'socket-unavailable'],[NaN,'socket-unavailable'],['1','socket-unavailable'],[null,'socket-unavailable']]){
   code=state;reads=0;versionReads=0;const result=await f.fn({operation:'ui.mode.get'});
   assert.equal(result.deckyBackendState,label,scriptName+' exact original backend state');
   assert.equal(result.deckyBackendProbeGap,undefined,scriptName+' no extra field for known socket state');
   assert.equal(reads,1,scriptName+' only existing socket property is read once');
   assert.equal(versionReads,1,scriptName+' active module skips the empty-document version read');
   assert.equal(result.deckyBackendConnected,Number.isInteger(state)?state===1:undefined);
   assert.equal(result.deckyClientConnected,true);assert.equal(result.deckyClientVerified,true);assert.equal(result.deckyHooksInstalled,true);assert.equal(result.mutated,false);
  }
  const build='a'.repeat(64),runId='b'.repeat(32),token='c'.repeat(64);
  f.window.__YMCC_DECKY_FRONTEND__.buildId=build;
  f.window.__YMCC_DECKY_MIRROR__={runId,frontendBuildId:build,token,endpoint:'ws://127.0.0.1:1234/mirror'};
  code=1;reads=0;versionReads=0;const bound=await f.fn({operation:'ui.mode.get'});
  assert.equal(versionReads,1,scriptName+' active bridge shares one loader version read');
  assert.equal(reads,1);assert.equal(bound.deckyBackendState,'socket-open');
  assert.equal(bound.deckyUpdateResidue?.loaderVersion,'v3.3.1');assert(!JSON.stringify(bound).includes(token));
  f.window.__YMCC_DECKY_MIRROR__={runId,frontendBuildId:build,revoked:true};
  versionReads=0;const retained=await f.fn({operation:'ui.mode.get'});
  assert.equal(versionReads,1,scriptName+' retained proof and official health share one version read');
  assert.equal(retained.deckyUpdateResidue?.frontendBuildId,build);assert.equal(retained.deckyUpdateResidue?.loaderVersion,'v3.3.1');
  assert.equal(retained.deckyEmptyFrontend,undefined);
  const originalLoader=f.window.DeckyPluginLoader;
  const readAccount=f.settings.m_CMInterface.steamid.GetAccountID;
  let replacementReads=0;
  const replacementLoader={deckyState:{publicState:()=>{replacementReads++;return {versionInfo:{current:'v0.0.0'}};}}};
  f.settings.m_CMInterface.steamid.GetAccountID=()=>{f.window.DeckyPluginLoader=replacementLoader;return readAccount();};
  reads=0;versionReads=0;const replaced=await f.fn({operation:'ui.mode.get'});
  assert.equal(versionReads,1);assert.equal(replacementReads,1);assert.equal(reads,0);
  assert.equal(replaced.deckyBackendProbeGap,'version-unreviewed');assert.equal(replaced.deckyBackendState,undefined);
  f.settings.m_CMInterface.steamid.GetAccountID=readAccount;
  f.window.DeckyPluginLoader=originalLoader;
  const readVersion=originalLoader.deckyState.publicState;
  let versionFailures=0;
  originalLoader.deckyState.publicState=()=>{if(++versionFailures===1)throw Error('private fixture token');return readVersion();};
  reads=0;const recoveredRead=await f.fn({operation:'ui.mode.get'});
  assert.equal(versionFailures,2);assert.equal(reads,1);assert.equal(recoveredRead.deckyBackendState,'socket-open');
  assert.equal(recoveredRead.deckyUpdateResidue?.loaderVersion,undefined);assert(!JSON.stringify(recoveredRead).includes('private fixture token'));
  originalLoader.deckyState.publicState=readVersion;
  delete f.window.__YMCC_DECKY_FRONTEND__;
  f.window.DeckyPluginLoader.plugins=[];
  f.window.__YMCC_DECKY_MIRROR__={runId,frontendBuildId:build,token,endpoint:'ws://127.0.0.1:1234/mirror'};
  versionReads=0;const empty=await f.fn({operation:'ui.mode.get'});
  assert.equal(versionReads,1,scriptName+' empty proof and official health share one version read');
  assert.equal(empty.deckyEmptyFrontend?.frontendBuildId,build);assert.equal(empty.deckyEmptyFrontend?.loaderVersion,'v3.3.1');
  assert.equal(empty.deckyUpdateResidue,undefined);assert(!JSON.stringify(empty).includes(token));
  f.window.DeckyPluginLoader.plugins.push({name:'other'});
  assert.equal((await f.fn({operation:'ui.mode.get'})).deckyEmptyFrontend,undefined);
  delete f.window.DeckyBackend;const missing=await f.fn({operation:'ui.mode.get'});assert.equal(missing.deckyBackendState,'socket-missing');assert.equal(missing.deckyBackendConnected,undefined);
  for(const [gap,configure] of [
   ['loader-not-present',()=>{delete f.window.DeckyPluginLoader;f.window.deckyHasLoaded=true;}],
   ['version-unavailable',()=>{f.window.DeckyPluginLoader={deckyState:{publicState:()=>({})}};}],
   ['version-unreviewed',()=>{f.window.DeckyPluginLoader.deckyState.publicState=()=>({versionInfo:{current:'v0.0.0'}});}],
   ['probe-read-failed',()=>{f.window.DeckyPluginLoader.deckyState.publicState=()=>{throw Error('private fixture token');};}],
   ['document-ineligible',()=>{f.window.top={};}],
  ]){
   configure();reads=0;f.window.DeckyBackend={ws};
   const result=await f.fn({operation:'ui.mode.get'});
   assert.equal(result.deckyBackendProbeGap,gap,scriptName+' diagnostic gap '+gap);
   for(const proof of ['deckyBackendState','deckyBackendConnected','deckyClientVerified','deckyHooksInstalled'])assert.equal(result[proof],undefined);
   assert.equal(reads,0,scriptName+' unreviewed state cannot probe a socket');
   assert.equal(result.mutated,false);assert(!JSON.stringify(result).includes('private fixture token'));
  }
  f.window.top=f.window;f.steamClient.UI.GetUIMode=async()=>7;
  const desktop=await f.fn({operation:'ui.mode.get'});assert.equal(desktop.deckyBackendProbeGap,undefined);
  assert.deepEqual(f.stats,{edits:0,saves:0,overlayWrites:0,loads:0});
 }
});
await test('Decky connection read rejects an open native peer with a disconnected current browser client',async()=>{
 const f=fixture();f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};f.steamClient.UI={GetUIMode:async()=>4};
 const hooks={qamBrowserViewPatch:{hasUnpatched:false},qamEmbeddedPatch:{hasUnpatched:false},tabs:[{id:999}]};
 f.window.__TABS_HOOK_INSTANCE=hooks;f.window.DeckyPluginLoader={tabsHook:hooks,deckyState:{publicState:()=>({versionInfo:{current:'v3.3.1'}})}};f.window.DeckyBackend={ws:{readyState:1}};
 const p={active:true,connectionReady:false,connectionChecking:false,qamReady:true};f.window.__YMCC_DECKY_FRONTEND__=p;
 const v4Tabs=[{id:999}];
 for(const current of ['v3.3.1','v4.0.0','v4.0.1']){
  if(current==='v4.0.0')hooks.qamState={publicState:()=>({tabs:v4Tabs})};
  f.window.DeckyPluginLoader.deckyState={publicState:()=>({versionInfo:{current}})};
  const probe=await f.fn({operation:'ui.mode.get'});
  assert.equal(probe.deckyBackendConnected,current==='v4.0.1'?undefined:true);
  assert.equal(probe.deckyHooksInstalled,current==='v4.0.1'?undefined:true);
  p.connectionReady=p.connectionVerified=true;
  p.homeMountMissing=true;
  const orphan=await f.fn({operation:'ui.mode.get'});
  assert.equal(orphan.deckyHooksInstalled,current==='v4.0.0'?false:probe.deckyHooksInstalled);
  if(current==='v4.0.0'){
   assert.equal(orphan.deckyClientVerified,true);
   assert.equal(orphan.deckyBackendConnected,true);
   Object.defineProperty(p,'homeMountMissing',{get(){throw Error('retired popup')},configurable:true});
   assert.equal((await f.fn({operation:'ui.mode.get'})).deckyHooksInstalled,true);
   delete p.homeMountMissing;
   p.qamReady=false;
   assert.equal((await f.fn({operation:'ui.mode.get'})).deckyHooksInstalled,false);
   p.qamReady=true;
   assert.equal((await f.fn({operation:'ui.mode.get'})).deckyHooksInstalled,true);
  }
  delete p.homeMountMissing;delete p.connectionVerified;p.connectionReady=false;
 }
 f.window.DeckyPluginLoader.deckyState={publicState:()=>({versionInfo:{current:'v4.0.0'}})};
 v4Tabs.length=0;
 assert.equal((await f.fn({operation:'ui.mode.get'})).deckyHooksInstalled,false,'stale v3 tabs cannot authorize v4');
 v4Tabs.push({id:999});delete hooks.tabs;
 const disconnected=await f.fn({operation:'ui.mode.get'});assert.equal(disconnected.deckyBackendConnected,true);assert.equal(disconnected.deckyHooksInstalled,true);assert.equal(disconnected.deckyClientConnected,false);
 p.connectionChecking=true;const pending=await f.fn({operation:'ui.mode.get'});assert.equal(pending.deckyClientChecking,true);assert.equal(pending.deckyClientConnected,false);
 p.connectionChecking=false;p.connectionReady=true;const connected=await f.fn({operation:'ui.mode.get'});assert.equal(connected.deckyClientConnected,true);assert.equal(connected.deckyClientChecking,false);
 assert.equal(connected.deckyClientVerified,undefined,'Legacy frontend does not fabricate native reply proof');
 p.connectionVerified=true;assert.equal((await f.fn({operation:'ui.mode.get'})).deckyClientVerified,true);
 p.connectionVerified=false;assert.equal((await f.fn({operation:'ui.mode.get'})).deckyClientVerified,false);
 for(const value of [1,'true',null,{}]){p.connectionVerified=value;assert.equal((await f.fn({operation:'ui.mode.get'})).deckyClientVerified,undefined);}
 Object.defineProperty(p,'connectionVerified',{get(){throw Error('PRIVATE');},configurable:true});
 const verifiedFailure=await f.fn({operation:'ui.mode.get'});assert.equal(verifiedFailure.deckyClientVerified,undefined);assert.equal(verifiedFailure.deckyClientConnected,true);delete p.connectionVerified;
 for(const broken of ['browser','embedded','console']){hooks.qamBrowserViewPatch.hasUnpatched=broken==='browser';hooks.qamEmbeddedPatch.hasUnpatched=broken==='embedded';p.qamReady=broken!=='console';assert.equal((await f.fn({operation:'ui.mode.get'})).deckyHooksInstalled,false);}
 hooks.qamBrowserViewPatch.hasUnpatched=false;hooks.qamEmbeddedPatch.hasUnpatched=false;p.qamReady=true;p.active=false;assert.equal((await f.fn({operation:'ui.mode.get'})).deckyClientConnected,false);
 // Finite diagnostics cannot change any original connection boolean or action.
 p.active=true;p.connectionReady=false;
 for(const state of ['disposed','native-run-missing','binding-run-missing','run-mismatch','socket-missing','socket-connecting','socket-closing','socket-closed','socket-unavailable','transport-unconfirmed','opening-reply-missing','connected','module-dismounted','frontend-absent','frontend-inactive','read-failed']){p.connectionState=state;const value=await f.fn({operation:'ui.mode.get'});assert.equal(value.deckyClientState,state);assert.equal(value.deckyClientConnected,false);}
 for(const state of [null,17,{token:'PRIVATE'},'https://private/token','not-a-known-state','x'.repeat(10000)]){p.connectionState=state;const value=await f.fn({operation:'ui.mode.get'});assert.equal(value.deckyClientState,undefined);}
 Object.defineProperty(p,'connectionState',{get(){throw Error('PRIVATE');},configurable:true});const failed=await f.fn({operation:'ui.mode.get'});assert.equal(failed.deckyClientState,'read-failed');assert.equal(failed.deckyBackendConnected,true);assert.equal(failed.deckyHooksInstalled,true);assert.equal(failed.deckyClientConnected,false);delete p.connectionState;
 p.active=false;assert.equal((await f.fn({operation:'ui.mode.get'})).deckyClientState,'frontend-inactive');delete f.window.__YMCC_DECKY_FRONTEND__;assert.equal((await f.fn({operation:'ui.mode.get'})).deckyClientState,'frontend-absent');f.window.__YMCC_DECKY_FRONTEND__=p;

 assert.deepEqual(f.stats,{edits:0,saves:0,overlayWrites:0,loads:0});
});
await test('Decky mode snapshot reads the current offline account without online/registry or business writes',async()=>{
 const f=fixture();f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};
 f.steamClient.UI={GetUIMode:async()=>4};f.steamClient.User={RegisterForLoginStateChange:()=>({unregister(){}}),RegisterForCurrentUserChanges:cb=>cb({strSteamID:'76561197960265770',bIsOfflineMode:true})};
 const r=await f.fn({operation:'ui.mode.get'});assert(r.ok&&!r.mutated);assert.equal(r.observedAccount,42);assert.equal(r.deckyAccountWatchAvailable,true);
 assert.equal(f.stats.edits+f.stats.saves+f.stats.overlayWrites,0);
 for(const value of [0,-1,1.5,0x100000000,'42']){f.settings.m_CMInterface.steamid.GetAccountID=()=>value;const bad=await f.fn({operation:'ui.mode.get'});assert(bad.ok&&!('observedAccount' in bad),'mode stays available but invalid account cannot authorize Decky');}
});
const modeDeclaration=fs.readFileSync('native/steam_live_script.h','utf8').match(/^inline constexpr const char kUiModeScript\[\] =\s*((?:R"YMSTEAM\([\s\S]*?\)YMSTEAM"\s*)+);/m);
assert(modeDeclaration,'embedded mode declaration missing');
const embeddedMode=[...modeDeclaration[1].matchAll(/R"YMSTEAM\(([\s\S]*?)\)YMSTEAM"/g)].map(m=>m[1]).join('');
for(const [label,script] of Object.entries({source,'embedded-mode':embeddedMode}))await test(label+': retained mode watcher honors unknown readback without resubscribing',async()=>{
 const f=fixture({source:script});
 f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};
 const watch={version:1,id:'retained',entries:3,mode:'bigpicture',revision:8,lastRaw:4,active:true};
 const original=watch.observe=value=>{
  if(value!==4&&value!==7)return;
  if(value===4&&watch.mode!=='bigpicture')watch.entries++;
  watch.mode=value===4?'bigpicture':'desktop';watch.lastRaw=value;watch.revision++;
 };
 f.window.__ymccSteamUiModeWatch=watch;
 let registrations=0,raw=99;
 f.steamClient.UI={GetUIMode:async()=>raw,RegisterForUIModeChanged:()=>{registrations++;}};
 const read=()=>f.fn({operation:'ui.mode.get'});
 assert.equal((await read()).mode,'unknown');
 assert.equal(watch.lastRaw,99);
 raw=4;
 assert.equal((await read()).modeEpoch,'retained:3');
 original(7);original(4);
 assert.equal((await read()).modeEpoch,'retained:4');
 assert.equal(registrations,0);assert.equal(watch.observe,original);
});
for(const [label,script] of Object.entries({source,'embedded-mode':embeddedMode}))await test(label+': newer unknown mode invalidates an in-flight Big Picture observation',async()=>{
 const f=fixture({source:script});
 f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};
 let notify,finish,reads=0;
 f.steamClient.UI={
  RegisterForUIModeChanged:cb=>{notify=cb;return {};},
  GetUIMode:()=>++reads===1?new Promise(resolve=>{finish=resolve;}):Promise.resolve(4)
 };
 const read=()=>f.fn({operation:'ui.mode.get'});
 const pending=read();
 notify(4);notify(99);finish(4);
 const stale=await pending;
 assert.equal(stale.mode,'unknown');assert.equal(stale.rawMode,99);
 assert.equal(f.window.__ymccSteamUiModeWatch.mode,'unknown','unknown cannot retain a live Big Picture confirmation');
 assert(!stale.deckyClientVerified);
 const current=await read();
 assert.equal(current.mode,'bigpicture');assert.equal(current.modeEpoch,stale.modeEpoch);
 notify(7);notify(99);notify(4);
 assert.equal(f.window.__ymccSteamUiModeWatch.entries,2,'desktop to Big Picture still advances the session');
 assert.equal(reads,2);
});
for(const [label,script] of Object.entries({source,'embedded-mode':embeddedMode}))await test(label+': Decky mode event survives timeout without granting readiness',async()=>{
 const timers=new Map();
 const f=fixture({source:script,globals:{
  setTimeout:(cb,ms)=>{timers.set(cb,ms);return cb;},clearTimeout:id=>timers.delete(id)
 }});
 f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};
 let notify,finish,reads=0,subscriptions=0;
 f.steamClient.UI={
  RegisterForUIModeChanged:cb=>{notify=cb;++subscriptions;return {};},
  GetUIMode:()=>++reads===1?new Promise(resolve=>{finish=resolve;}):Promise.resolve(4)
 };
 const read=()=>f.fn({operation:'ui.mode.get'});
 const pending=read();
 notify(7);notify(4);
 const watch=f.window.__ymccSteamUiModeWatch;
 assert.equal(watch.entries,1);
 assert.deepEqual([...timers.values()],[4000]);
 timers.keys().next().value();
 const expired=await pending;
 assert.equal(expired.reason,'live-timeout');assert(!expired.ok&&!expired.deckyClientVerified);
 assert.equal(timers.size,0);assert(!f.window.__ymccSteamLiveBusy);
 const current=await read();
 assert(current.ok);assert.equal(current.mode,'bigpicture');assert.equal(current.modeEpoch,watch.id+':1');
 finish(7);await Promise.resolve();await Promise.resolve();
 assert.equal(watch.mode,'bigpicture');assert.equal(watch.entries,1);
 assert.equal(subscriptions,1);assert.equal(reads,2);assert.equal(timers.size,0);
});
for(const [label,script] of Object.entries({source,'embedded-mode':embeddedMode}))await test(label+': Decky mode timeout releases the slot and ignores late replies',async()=>{
 const timers=new Map();
 const f=fixture({source:script,globals:{
  setTimeout:(cb,ms)=>{timers.set(cb,ms);return cb;},clearTimeout:id=>timers.delete(id)
 }});
 f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};
 let finish,subscriptions=0,reads=0;
 f.steamClient.UI={
  RegisterForUIModeChanged:()=>{++subscriptions;return {};},
  GetUIMode:()=>++reads===1?new Promise(resolve=>{finish=resolve;}):Promise.resolve(4)
 };
 const read=()=>f.fn({operation:'ui.mode.get'});
 const pending=read();
 assert.deepEqual([...timers.values()],[4000]);
 assert.equal((await read()).reason,'live-busy');
 timers.keys().next().value();
 const expired=await pending;
 assert.equal(expired.reason,'live-timeout');assert.equal(expired.mutated,false);
 assert.equal(timers.size,0);assert(!f.window.__ymccSteamLiveBusy);
 const restored=await read();
 assert(restored.ok);const watch=f.window.__ymccSteamUiModeWatch;
 assert.equal(watch.mode,'bigpicture');const revision=watch.revision;
 finish(7);await Promise.resolve();await Promise.resolve();
 assert.equal(watch.mode,'bigpicture');assert.equal(watch.revision,revision);
 assert.equal(subscriptions,1);assert.equal(reads,2);assert.equal(timers.size,0);
});
for(const [label,script] of Object.entries({source,'embedded-mode':embeddedMode}))await test(label+': Decky current-user proof revokes immediately and recovers only on current readback',async()=>{
 const f=fixture({source:script});f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};f.steamClient.UI={GetUIMode:async()=>4};
 let account=42,callback,loginCallback,currentRegistrations=0,loginRegistrations=0;
 f.settings.m_CMInterface.steamid.GetAccountID=()=>account;
 f.steamClient.User={RegisterForLoginStateChange:cb=>{loginRegistrations++;loginCallback=cb;},RegisterForCurrentUserChanges:cb=>{currentRegistrations++;callback=cb;cb({strSteamID:'76561197960265770',bIsOfflineMode:true});}};
 const readMode=()=>f.fn({operation:'ui.mode.get'});
 assert.equal((await readMode()).deckyAccountWatchAvailable,true);const watch=f.window.__YMCC_DECKY_ACCOUNT_WATCH__;
 let changes=0;const off=watch.subscribe(()=>changes++);callback({strSteamID:'76561197960265770',bIsOfflineMode:false});assert(watch.read(42));
 await readMode();assert.equal(changes,1);
 loginCallback('');assert(!watch.read(42),'logout must revoke even while old UI object exists');
 account=0;
 for(const id of ['0','76561197960265771','invalid',42,'18446744073709551616','76561197960265770']){callback({strSteamID:id});assert(!watch.read(42));}
 const out=await readMode();assert(out.ok&&!out.mutated);assert.equal(out.observedAccount,undefined);assert.equal(out.deckyAccountWatchAvailable,false);
 loginCallback('');account=42;assert(!watch.read(42),'same account must wait for fresh mode readback after logout');
 const beforeReturn=changes,returned=await readMode();assert.equal(returned.observedAccount,42);assert.equal(returned.deckyAccountWatchAvailable,true);assert(watch.read(42));assert(!watch.read(43));assert.equal(changes,beforeReturn+1);
 await readMode();assert.equal(changes,beforeReturn+1,'healthy mode reads must not emit another notification');
 assert.equal(currentRegistrations,1);assert.equal(loginRegistrations,1);
 off();const before=changes;callback({strSteamID:'0'});assert.equal(changes,before);
 assert.deepEqual(f.stats,{edits:0,saves:0,overlayWrites:0,loads:0});
});
await test('revoked bridge permits only exact retained-document provenance without restoring its old credentials',async()=>{
 const f=fixture();f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};f.steamClient.UI={GetUIMode:async()=>4};
 f.window.__YMCC_DECKY_FRONTEND__={active:true,buildId:'a'.repeat(64)};f.window.DeckyPluginLoader={deckyState:{publicState:()=>({versionInfo:{current:'v3.3.1'}})}};
 f.window.__YMCC_DECKY_MIRROR__={runId:'b'.repeat(32),frontendBuildId:'a'.repeat(64),revoked:true};
 const good=await f.fn({operation:'ui.mode.get'});assert.equal(good.deckyUpdateResidue?.frontendBuildId,'a'.repeat(64));assert.equal(f.window.__YMCC_DECKY_MIRROR__.token,undefined);
 f.window.__YMCC_DECKY_MIRROR__.frontendBuildId='c'.repeat(64);assert.equal((await f.fn({operation:'ui.mode.get'})).deckyUpdateResidue,undefined);
});
await test('failed account-hook installation keeps validating live readback without registering again',async()=>{
 const f=fixture();f.window.top=f.window;f.window.location={origin:'https://steamloopback.host'};f.steamClient.UI={GetUIMode:async()=>4};let currentAttempts=0,loginAttempts=0;
 f.steamClient.User={RegisterForCurrentUserChanges:cb=>{currentAttempts++;cb({strSteamID:'76561197960265770'});},RegisterForLoginStateChange:()=>{loginAttempts++;throw Error('native-hook-unavailable');}};
 for(let i=0;i<100;i++){const r=await f.fn({operation:'ui.mode.get'});assert(r.ok&&!r.mutated&&r.deckyAccountWatchAvailable);assert.equal(r.observedAccount,42);}
 f.settings.m_CMInterface.steamid.GetAccountID=()=>0;const gone=await f.fn({operation:'ui.mode.get'});assert(gone.ok&&!gone.deckyAccountWatchAvailable);assert.equal(gone.observedAccount,undefined);
 assert.equal(currentAttempts,1);assert.equal(loginAttempts,1);
});
}
if (selectedCaseNames.length) assert.deepEqual([...results].sort(), [...selectedCaseNames].sort(), 'steam live selected case set mismatch');
console.log(JSON.stringify({suite:'Steam live production JS mocked',passed:results.length,cases:results,selectedCaseNames,hardwareOperations:0,...directedEvidence},null,2));
