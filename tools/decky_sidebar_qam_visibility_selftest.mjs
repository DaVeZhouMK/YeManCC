// Exact cached upstream hooks + production plugin/client, inert React and sockets. Not actual Steam or DFL layout.
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import crypto from 'node:crypto';
import {createRequire} from 'node:module';import {execFileSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..');
const archive='G:/YeManCC-Work/Archives/Steam-QAM-YMCC-Wishlist-20261009';
const require=createRequire(path.join(root,'package.json')),{build,transformSync}=require('esbuild');
const args=process.argv.slice(2),baseline=args[0]==='--baseline';
assert(args.length===(baseline?1:0),'Expected no arguments or --baseline');
const legacyBytes=execFileSync('tar',['-xOf',path.join(archive,'downloads/decky--ui--4.12.1.tgz'),'package/dist/custom-hooks/useQuickAccessVisible.js']);
const modernFile=path.join(archive,'sources/SteamDeckHomebrew--decky-loader/decky-loader-75563316f9119ee7e36be7f43885be65e877fad0/frontend/src/components/QuickAccessVisibleState.tsx');
const legacyCode=transformSync(legacyBytes.toString(),{loader:'js',format:'cjs'}).code;
const legacyHookSha256=crypto.createHash('sha256').update(legacyBytes).digest('hex');
let modernCode,code;
if(!baseline){
  modernCode=transformSync(fs.readFileSync(modernFile,'utf8'),{loader:'tsx',format:'cjs',jsxFactory:'SP_REACT.createElement'}).code;
  const {monitorHudVuePlugin}=await import('./monitor_hud_vue_build.mjs');
  const plugins=[...(await import('./decky_sidebar_decky_api_build.mjs')).deckyApiPlugins(),monitorHudVuePlugin(root)];
  const bundle=await build({entryPoints:[path.join(root,'decky-plugin/src/index.tsx')],bundle:true,write:false,format:'cjs',platform:'browser',target:'es2020',jsxFactory:'SP_REACT.createElement',jsxFragment:'SP_REACT.Fragment',define:{__YMCC_DECKY_BUILD_ID__:JSON.stringify('a'.repeat(64))},plugins});
  code=bundle.outputFiles[0].text;
}
function harness({navPresent=false,documentHidden=false,visible=false,apiMissing=false,apiOneOnly=false,panelNode=null,now=()=>0,onHost}={}){
  const primary={slots:[],effects:[],node:panelNode},mounted=new Set([primary]);
  let {slots,effects}=primary;
  const contexts=[],events=new Map(),sockets=[],timers=new Map(),connectCalls=[],errors=[];
  let cursor=0,timerId=0,navCalls=0,documentListeners=0;
  const React={
    forwardRef:render=>render,
    createElement:(type,props,...children)=>({type,props:props??{},children}),Fragment:'Fragment',
    createContext:value=>{const context={value,Provider:'Provider'};contexts.push(context);return context;},
    useContext:context=>{cursor++;return context.value;},
    useRef:initial=>{const index=cursor++;if(!(index in slots))slots[index]={current:initial};return slots[index];},
    useState:initial=>{const stateSlots=slots,index=cursor++;if(!(index in stateSlots))stateSlots[index]=typeof initial==='function'?initial():initial;return [stateSlots[index],value=>{stateSlots[index]=typeof value==='function'?value(stateSlots[index]):value;}];},
    useEffect:(callback,deps)=>{const index=cursor++,old=effects[index];if(!old||deps.length!==old.deps.length||deps.some((value,i)=>!Object.is(value,old.deps[i])))effects[index]={callback,deps,cleanup:old?.cleanup,pending:true};}
  };
  React.useLayoutEffect=React.useEffect;
  const document={hidden:documentHidden};
  const quickWindow={document,addEventListener:()=>{documentListeners++;},removeEventListener:()=>{documentListeners--;}};
  const evaluate=(source,extra)=>{const module={exports:{}};vm.runInNewContext(source,{module,exports:module.exports,SP_REACT:React,console:{error:value=>errors.push(String(value)),warn:value=>errors.push(String(value)),log:()=>{}},...extra});return module.exports;};
  const legacy=evaluate(legacyCode,{require:name=>{if(name==='react')return React;if(name==='../utils')return {getGamepadNavigationTrees:()=>{navCalls++;return navPresent?[{id:'QuickAccess-NA',m_Root:{m_element:{ownerDocument:{defaultView:quickWindow}}}}]:[];}};throw Error('Unexpected legacy import '+name);}});
  if(baseline){
    const observedVisible=legacy.useQuickAccessVisible();
    for(const effect of effects)if(effect?.pending)effect.cleanup=effect.callback();
    const listenersBeforeCleanup=documentListeners;
    for(const effect of effects)effect?.cleanup?.();
    return {observedVisible,navCalls,listenersBeforeCleanup,listenersAfterCleanup:documentListeners,errors};
  }
  const modern=evaluate(modernCode,{require:name=>{assert.equal(name,'react');return React;}});
  assert.equal(contexts.length,1);contexts[0].value=visible;
  const window={setTimeout:(action,delay)=>{const id=++timerId;timers.set(id,{action,delay});return id;},clearTimeout:id=>timers.delete(id),__YMCC_DECKY_MIRROR__:{endpoint:'ws://127.0.0.1:12345/mirror',token:'UI-TEST-ONLY',runId:'run-1'},addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:(name,fn)=>{if(events.get(name)===fn)events.delete(name);}};
  window.dispatchEvent=event=>{events.get(event.type)?.(event);return true;};
  onHost?.(window);
  if(!apiMissing)window.__DECKY_SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED_deckyLoaderAPIInit={connect:(version,name)=>{connectCalls.push({version,name});if(apiOneOnly&&version===2)throw Error('Version2 unavailable');return {_version:apiOneOnly?1:2,useQuickAccessVisible:apiOneOnly?undefined:modern.useQuickAccessVisible};}};
  class Socket{
    listeners=new Map();sent=[];closed=false;readyState=0;
    constructor(url){this.url=url;sockets.push(this);}
    addEventListener(name,fn){this.listeners.set(name,fn);}removeEventListener(name,fn){if(this.listeners.get(name)===fn)this.listeners.delete(name);}
    send(value){assert.equal(this.readyState,1);this.sent.push(JSON.parse(value));}close(code){if(this.closed)return;this.closed=true;this.closeCode=code;this.readyState=3;this.listeners.get('close')?.();}
    emit(name,value){if(name==='open')this.readyState=1;this.listeners.get(name)?.({data:JSON.stringify(value)});}
  }
  const DFL={PanelSection:'PanelSection',PanelSectionRow:'PanelSectionRow',SliderField:'SliderField',DropdownItem:'DropdownItem',ToggleField:'ToggleField',Router:{},useQuickAccessVisible:legacy.useQuickAccessVisible};
  const module={exports:{}};
  let businessClones=0;
  const clone=value=>{
    if(value?.snapshot?.runId&&typeof value.connected==='boolean')businessClones++;
    return structuredClone(value);
  };
  const context=vm.createContext({module,exports:module.exports,SP_REACT:React,DFL,window,Event,WebSocket:Socket,crypto:{randomUUID:()=> 'ui-client-test'},structuredClone:clone,console:{warn:value=>errors.push(String(value)),error:value=>errors.push(String(value)),log:()=>{}},setTimeout:window.setTimeout,clearTimeout:window.clearTimeout});
  context.performance={now};
  let plugin,error;
  try{vm.runInContext(code,context);plugin=module.exports.default();}catch(failure){error=failure;}
  function steamModeReader(script,{backendOpen=false}={}){
    let modeChanged,nextRead=4,registrations=0;
    const hooks={qamBrowserViewPatch:{hasUnpatched:false},tabs:[{id:999}]};
    window.top=window;
    window.location=context.location={origin:'https://steamloopback.host'};
    window.DeckyPluginLoader={tabsHook:hooks,deckyState:{publicState:()=>({versionInfo:{current:'v3.3.1'}})}};
    window.__TABS_HOOK_INSTANCE=hooks;
    if(backendOpen)window.DeckyBackend={ws:{readyState:1}};
    window.SteamClient=context.SteamClient={UI:{GetUIMode:()=>nextRead,RegisterForUIModeChanged:fn=>{registrations++;modeChanged=fn;}}};
    const modeGet=vm.runInContext(script,context);
    return {read:()=>modeGet({operation:'ui.mode.get'}),observe:value=>modeChanged(value),setReply:value=>{nextRead=value;},registrations:()=>registrations};
  }
  // Render the gear projection against the same received state without
  // mounting a third subscriber or counting it as a native Y commit.
  function gear(panel=primary){
    ({slots,effects}=panel);cursor=0;
    return plugin.content.type({gear:true});
  }
  function render(panel=primary,beforeCommit){
    assert.ok(plugin,error?.message);assert(mounted.has(panel));
    ({slots,effects}=panel);cursor=0;
    const tree=plugin.content.type();
    beforeCommit?.();
    if(panel.node){assert(tree.props.ref);tree.props.ref.current=panel.node;}
    for(const effect of effects){if(effect?.pending){effect.cleanup?.();effect.pending=false;effect.cleanup=effect.callback();}}
    return tree;
  }
  function retire(panel){if(mounted.delete(panel))for(const effect of panel.effects)effect?.cleanup?.();}
  function secondPanel(node){
    const panel={slots:[],effects:[],node};mounted.add(panel);
    return {gear:()=>gear(panel),render:beforeCommit=>render(panel,beforeCommit),clones:()=>businessClones,unmount:()=>retire(panel)};
  }
  function unmount(){for(const panel of mounted)retire(panel);plugin?.onDismount();}
  function replaceBootstrap(fields){window.__YMCC_DECKY_MIRROR__={...window.__YMCC_DECKY_MIRROR__,...fields};}
  return {gear,render:()=>render(),unmount,secondPanel,unmountPrimary:()=>retire(primary),plugin,error,sockets,timers,events,connectCalls,errors,steamModeReader,replaceBootstrap,panelState:()=>window.__YMCC_DECKY_FRONTEND__?.qamPanelState,setVisible:value=>contexts[0].value=value,bootstrapEvent:()=>events.get('ymcc-decky-bootstrap')?.(),navCalls:()=>navCalls,documentListeners:()=>documentListeners,fireDelay:delay=>{for(const [id,timer] of [...timers])if(timer.delay===delay){timers.delete(id);timer.action();}},seed:(facts={})=>{const socket=sockets.at(-1);if(socket.readyState===0)socket.emit('open',{});socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:{powerSource:'ac',runId:'run-1',generation:1,revision:1,ready:true,game:{label:'Test',identity:'fixture-exe',fields:{acMode:{value:'default',choices:[{data:'default',label:'Global'},{data:'performance',label:'Performance'}],supported:true},padPersona:{value:'follow',choices:[{data:'follow',label:'Follow'},{data:'elite',label:'Xbox'}],supported:true}}},fan:{enabled:false,supported:true,preset:'balanced',choices:[{data:'soft',label:'Soft'}],canToggle:true},actions:{fan:true,game:true},...facts}});}};
}
const cases=[];async function check(name,fn){await fn();cases.push(name);}
if(baseline){
  const missing=harness({navPresent:false}),hidden=harness({navPresent:true,documentHidden:true});
  assert.deepEqual(missing,{observedVisible:true,navCalls:2,listenersBeforeCleanup:0,listenersAfterCleanup:0,errors:['Could not get window of QuickAccess menu!']});
  assert.deepEqual(hidden,{observedVisible:false,navCalls:2,listenersBeforeCleanup:1,listenersAfterCleanup:0,errors:[]});
  console.log(JSON.stringify({phase:'legacy-hook-baseline',cases:2,missing,hidden,legacyHookSha256,actualLegacyNpmHookExecuted:true,actualProductionPluginClientExecuted:false,actualSteam:false}));
  process.exit(0);
}
function settleConnectionProbe(socket){
  assert.equal(socket.sent.length,1);
  const [probe]=socket.sent;
  assert.equal(probe.command,'snapshot');
  assert.equal(probe.requestSource,'socket-open-probe');
  assert.equal(typeof probe.probeId,'string');
  socket.emit('message',{type:'snapshot',runId:'run-1',probeId:probe.probeId,snapshot:{runId:'run-1',generation:1,revision:1,ready:true,powerSource:'ac',game:null,provenance:{kind:'ymcc-native',pid:123},fan:{enabled:false,supported:false,preset:'balanced',choices:[],canToggle:false},actions:{fan:false,game:false}}});
}
for(const elapsed of [9999,10000]){
  await check(`bundled plugin handles passive open at ${elapsed} ms`,async()=>{
    let now=0;
    const h=harness({now:()=>now});
    try{
      assert.ok(h.plugin,h.error?.message);
      const [first]=h.sockets;
      assert.ok(first);
      assert.deepEqual([...h.timers.values()].map(t=>t.delay),[10000]);
      now=elapsed;first.emit('open');
      assert.equal(first.closed,elapsed===10000);
      if(elapsed===10000){
        assert.deepEqual(first.sent,[]);
        assert.deepEqual([...h.timers.values()].map(t=>t.delay),[250]);
        now+=250;
        h.fireDelay(250);
        assert.equal(h.sockets.length,2);
        h.sockets[1].emit('open');
      }
      const active=h.sockets.at(-1);
      assert.deepEqual([...h.timers.values()].map(t=>t.delay),[15000,15000]);
      settleConnectionProbe(active);
      await new Promise(setImmediate);
      assert.deepEqual(active.sent.map(p=>[p.command,p.requestSource]),[['snapshot','socket-open-probe'],['snapshot','demand-stop']]);
      assert.equal(active.sent[1].subscribe,false);
      assert.equal(active.closed,false);
      assert.equal(h.sockets.length,elapsed===10000?2:1);
      assert.equal(h.timers.size,0);
    }finally{h.unmount();}
    assert(h.sockets.every(socket=>socket.closed));
    assert.equal(h.timers.size,0);
  });
}
for(const elapsed of [14999,15000]){
  await check(`visible QAM handles an ordinary snapshot at ${elapsed} ms`,async()=>{
    let now=0;
    const h=harness({now:()=>now,panelNode:{isConnected:true}});
    const provenance={kind:'ymcc-native',pid:123};
    try{
      const [first]=h.sockets;
      first.emit('open');
      settleConnectionProbe(first);
      await new Promise(setImmediate);
      assert.equal(h.timers.size,0);
      h.setVisible(true);h.render();
      assert.equal(h.panelState(),'committed');
      assert.deepEqual([...h.timers.values()].map(t=>t.delay),[15000]);
      now=elapsed;
      h.seed({provenance});h.render();
      if(elapsed===15000){
        assert.equal(first.closeCode,4001);
        assert.equal(h.panelState(),'committed');
        assert.deepEqual([...h.timers.values()].map(t=>t.delay),[250]);
        now+=250;h.fireDelay(250);
        assert.equal(h.sockets.length,2);
        const next=h.sockets[1];next.emit('open');
        assert.deepEqual(next.sent.map(p=>[p.command,p.requestSource]),[['snapshot','socket-open']]);
        h.seed({provenance});
        assert.equal(h.panelState(),'committed');
        h.render();
      }else{
        assert.equal(first.closed,false);
        assert.equal(h.sockets.length,1);
      }
      assert.equal(h.panelState(),'native-ready-commit');
      assert.equal(h.timers.size,0);
      assert(h.sockets.flatMap(socket=>socket.sent).every(p=>p.command==='snapshot'));
    }finally{h.unmount();}
    assert(h.sockets.every(socket=>socket.closed));
    assert.equal(h.timers.size,0);
  });
}
await check('both production mode scripts read the live plugin panel after the async Steam mode reply',async()=>{
  const source=fs.readFileSync(path.join(root,'native/steam_live.js'),'utf8');
  const header=fs.readFileSync(path.join(root,'native/steam_live_script.h'),'utf8');
  const embedded=header.split('inline constexpr const char kUiModeScript[] =')[1]?.split('inline constexpr const char kLightGamepadScript[] =')[0];
  assert(embedded,'Missing embedded UI mode script');
  const compact=[...embedded.matchAll(/R"YMSTEAM\(([\s\S]*?)\)YMSTEAM"/g)].map(match=>match[1]).join('');
  for(const [form,script] of [['source',source],['embedded',compact]]){
    const node={isConnected:true},h=harness({visible:true,panelNode:node});
    const checkMode=(result,mode,state)=>{
      assert.equal(result.ok,true,`${form}: ${result.reason??'mode read failed'}`);
      assert.equal(result.mode,mode,form);
      assert.equal(Object.hasOwn(result,'deckyQamPanelState'),state!==undefined,form);
      assert.equal(result.deckyQamPanelState,state,form);
      assert.equal(result.mutated,false,form);
    };
    try{
      h.render();h.seed({provenance:{kind:'ymcc-native',pid:123}});
      const mode=h.steamModeReader(script),[socket]=h.sockets,before=socket.sent.length;
      checkMode(await mode.read(),'bigpicture','committed');
      h.render();
      checkMode(await mode.read(),'bigpicture','native-ready-commit');
      let reply;
      mode.setReply(new Promise(resolve=>{reply=resolve;}));
      const rebinding=mode.read();
      h.replaceBootstrap({token:'UI-TEST-REPLACEMENT'});
      reply(4);
      checkMode(await rebinding,'bigpicture','committed');
      h.replaceBootstrap({token:'UI-TEST-ONLY'});
      assert.equal(h.panelState(),'native-ready-commit',form);
      mode.setReply(new Promise(resolve=>{reply=resolve;}));
      const leaving=mode.read();
      mode.observe(7);reply(4);
      checkMode(await leaving,'desktop',undefined);
      assert.equal(h.panelState(),'native-ready-commit',form);
      mode.setReply(new Promise(resolve=>{reply=resolve;}));
      const detached=mode.read();
      mode.observe(4);node.isConnected=false;reply(4);
      checkMode(await detached,'bigpicture','unobserved');
      assert.equal(mode.registrations(),1,form);
      assert.equal(h.sockets.length,1,form);
      assert.equal(socket.sent.length,before,form);
      assert.equal(h.timers.size,0,form);
    }finally{h.unmount();}
    assert(h.sockets.every(socket=>socket.closed),form);
    assert.equal(h.timers.size,0,form);
  }
});
await check('same-run reconnect cannot reuse a QAM ready commit before React commits',()=>{
  const h=harness({visible:true,panelNode:{isConnected:true}});
  const native={kind:'ymcc-native',pid:123};
  try{
    h.render();h.seed({provenance:native});h.render();
    assert.equal(h.panelState(),'native-ready-commit');
    h.sockets[0].close();
    assert.equal(h.panelState(),'committed','Closing the transport must retire its ready proof before React rerenders');
    h.fireDelay(250);
    assert.equal(h.sockets.length,2);
    h.seed({provenance:native});
    assert.equal(h.panelState(),'committed','Same run, generation and revision still need a new layout commit');
    h.render();
    assert.equal(h.panelState(),'native-ready-commit');
    h.seed({revision:2,ready:false,provenance:native});
    assert.equal(h.panelState(),'committed');
    h.seed({revision:3,provenance:native});
    assert.equal(h.panelState(),'committed','A readiness gap must retire the old commit even without an intermediate render');
    h.render();
    assert.equal(h.panelState(),'native-ready-commit');
    h.seed({revision:4,provenance:native});
    assert.equal(h.panelState(),'native-ready-commit','Continuous readiness need not renew a layout receipt on each revision');
    h.seed({generation:2,revision:5,provenance:native});
    assert.equal(h.panelState(),'committed','A different generation cannot borrow the old ready commit');
    h.render();
    assert.equal(h.panelState(),'native-ready-commit');
    assert(h.sockets.flatMap(socket=>socket.sent).every(p=>p.command==='snapshot'));
  }finally{h.unmount();}
  assert.equal(h.timers.size,0);
});
for(const edge of ['ac-dc','same-generation-ready','ac-dc-ac','unknown'])await check('panel commit follows power change '+edge,()=>{
  const h=harness({visible:true,panelNode:{isConnected:true}});
  const native={provenance:{kind:'ymcc-native',pid:123},performancePowerRevision:7};
  try{
    h.render();h.seed(native);h.render();
    assert.equal(h.panelState(),'native-ready-commit');
    const sent=h.sockets[0].sent.length,timers=h.timers.size;
    const next=edge==='same-generation-ready'?{...native,performancePowerRevision:8}:
      {...native,powerSource:edge==='unknown'?null:'dc'};
    h.seed({...next,revision:2});
    const current=edge==='ac-dc-ac'?native:next;
    if(edge==='ac-dc-ac')h.seed({...current,revision:3});
    assert.equal(h.panelState(),'committed','old power controls still await a new React commit');
    h.render();assert.equal(h.panelState(),'native-ready-commit');
    h.seed({...current,revision:4});
    assert.equal(h.panelState(),'native-ready-commit','unchanged power keeps the current receipt');
    assert.equal(h.sockets[0].sent.length,sent);assert.equal(h.timers.size,timers);
  }finally{h.unmount();}
  assert.equal(h.timers.size,0);
});
for(const edge of ['switch','restart','exit','launch','switch-back'])await check('native-ready-commit follows the current game after '+edge,()=>{
  const h=harness({visible:true,panelNode:{isConnected:true}});
  const provenance={kind:'ymcc-native',pid:123};
  const card=(name,birth)=>({label:name,identity:JSON.stringify([name,name+'.exe',101,birth,1]),fields:{}});
  const first=card('first','10100'),second=card('second','10200');
  const origin=edge==='launch'?null:first;
  const next=edge==='launch'?first:edge==='exit'?null:edge==='restart'?card('first','10101'):second;
  try{
    h.render();h.seed({provenance,game:origin});h.render();
    assert.equal(h.panelState(),'native-ready-commit');
    const sent=h.sockets[0].sent.length,timers=h.timers.size;
    h.seed({provenance,game:next,revision:2});
    if(edge==='switch-back')h.seed({provenance,game:first,revision:3});
    assert.equal(h.panelState(),'committed','old game must lose its ready receipt before the next layout commit');
    h.render();assert.equal(h.panelState(),'native-ready-commit');
    const game=edge==='switch-back'?first:next;
    h.seed({provenance,game:game?{...game,label:'updated'}:null,revision:4});
    assert.equal(h.panelState(),'native-ready-commit','same target remains continuously ready');
    assert.equal(h.sockets[0].sent.length,sent);assert.equal(h.timers.size,timers);
  }finally{h.unmount();}
  assert.equal(h.timers.size,0);
});
await check('new native snapshot producer needs a new QAM ready commit',()=>{
  const h=harness({visible:true,panelNode:{isConnected:true}});
  try{
    h.render();h.seed({provenance:{kind:'ymcc-native',pid:123}});h.render();
    assert.equal(h.panelState(),'native-ready-commit');
    h.seed({revision:2,provenance:{kind:'ymcc-native',pid:124}});
    assert.equal(h.panelState(),'committed','A changed native producer must retire the previous ready commit');
    h.render();
    assert.equal(h.panelState(),'native-ready-commit');
    assert.equal(h.sockets.length,1);
  }finally{h.unmount();}
  assert.equal(h.timers.size,0);
});
await check('same-run bootstrap replacement retires the old ready proof before notification',()=>{
  const h=harness({visible:true,panelNode:{isConnected:true}});
  const native={kind:'ymcc-native',pid:123};
  try{
    h.render();h.seed({provenance:native});h.render();
    h.replaceBootstrap({});
    assert.equal(h.panelState(),'native-ready-commit','Equivalent bootstrap objects retain their proof');
    const [old]=h.sockets,before=old.sent.length;
    h.replaceBootstrap({token:'UI-TEST-REPLACEMENT'});
    assert.equal(h.panelState(),'committed','The published binding changed before the client received its event');
    assert.equal(h.sockets.length,1);assert.equal(old.closed,false);assert.equal(old.sent.length,before);
    h.bootstrapEvent();
    assert.equal(old.closed,true);assert.equal(h.sockets.length,2);
    h.seed({provenance:native});
    assert.equal(h.panelState(),'committed','The replacement needs its own commit');
    h.render();assert.equal(h.panelState(),'native-ready-commit');
    assert(h.sockets.flatMap(socket=>socket.sent).every(p=>p.command==='snapshot'));
  }finally{h.unmount();}
  assert.equal(h.timers.size,0);
});
await check('power renewal during QAM replacement requires the attached panel to commit',()=>{
  const oldRoot={isConnected:true},h=harness({visible:true,panelNode:oldRoot});
  const native={provenance:{kind:'ymcc-native',pid:123},performancePowerRevision:7};
  try{
    h.render();h.seed(native);h.render();
    const successor=h.secondPanel({isConnected:true});
    const sent=h.sockets[0].sent.length,timers=h.timers.size;
    successor.render(()=>h.seed({...native,revision:2,performancePowerRevision:8}));
    assert.equal(h.panelState(),'committed','neither page has committed the renewed power view');
    h.render();assert.equal(h.panelState(),'native-ready-commit');
    oldRoot.isConnected=false;
    assert.equal(h.panelState(),'committed','detached node cannot qualify the replacement');
    h.unmountPrimary();
    successor.render();
    assert.equal(h.panelState(),'native-ready-commit');
    assert.equal(h.sockets[0].sent.length,sent);assert.equal(h.timers.size,timers);
    successor.unmount();
    assert.equal(h.panelState(),'unobserved');
  }finally{h.unmount();}
  assert.equal(h.timers.size,0);
});
await check('a snapshot arriving between QAM render and subscription reaches the successor',()=>{
  const h=harness({visible:true,panelNode:{isConnected:true}});
  try{
    h.render();h.seed();seedGyro(h);h.render();
    const successor=h.secondPanel({isConnected:true});
    const first=successor.render(()=>seedGyro(h,{enabled:false,revision:3}));
    assert.equal(gyroToggles(first)[0].props.checked,true);
    assert.equal(gyroToggles(successor.render())[0].props.checked,false,'layout subscription must catch a newer publication');
    successor.unmount();
  }finally{h.unmount();}
});
await check('unmounting the old QAM Content keeps the successor commit and subscription',()=>{
  const firstNode={isConnected:true},h=harness({visible:true,panelNode:firstNode});
  try{
    h.render();h.seed({provenance:{kind:'ymcc-native',pid:123}});h.render();
    assert.equal(h.panelState(),'native-ready-commit');
    const [socket]=h.sockets,before=socket.sent.length;
    const successor=h.secondPanel({isConnected:true}),beforeClones=successor.clones();
    successor.render();successor.render();
    assert.equal(successor.clones()-beforeClones,1,'unchanged visible mount should detach one business snapshot');
    const beforeDisplay=successor.clones();
    const patch=(status,running,revision=1)=>socket.emit('message',{type:'snapshot',displayOnly:true,runId:'run-1',
      snapshot:{runId:'run-1',revision,generation:1,gameSteam:{schemaVersion:1,game:null,steam:{status,currentSource:false,processValidated:false}},
        ...(running===undefined?{}:{losslessProgram:{known:true,running}})}});
    const label=tree=>JSON.stringify(tree,(_key,value)=>typeof value==='function'?undefined:value).match(/小黄鸭(?:已运行|未运行|状态待确认)/)?.[0];
    for(let i=0;i<20;i++)patch(i%2?'unknown':'pending');
    const metadataClones=successor.clones()-beforeDisplay;
    for(let i=0;i<20;i++)patch('unknown',!!(i%2));
    const lampClones=successor.clones()-beforeDisplay-metadataClones;
    console.log(JSON.stringify({displayCost:{panels:2,updatesPerKind:20,metadataClones,lampClones}}));
    patch('pending',false,0);
    assert.equal(label(h.render()),undefined,'the moved lamp no longer renders on Y');
    assert.equal(label(h.gear()),'小黄鸭已运行');
    assert.equal(label(successor.gear()),'小黄鸭已运行');
    patch('pending',false);
    assert.equal(label(successor.gear()),'小黄鸭未运行');
    assert.equal(h.panelState(),'native-ready-commit');
    assert.deepEqual([metadataClones,lampClones],[0,0],'only display facts changed, no complete business copy');
    firstNode.isConnected=false;
    assert.equal(h.panelState(),'native-ready-commit','The successor owns the only attached ready commit');
    h.unmountPrimary();
    assert.equal(h.panelState(),'native-ready-commit');
    assert.equal(socket.sent.length,before,'The old cleanup must not pause the successor');
    h.seed({revision:2,ready:false,provenance:{kind:'ymcc-native',pid:123}});successor.render();
    assert.equal(h.panelState(),'committed','The successor remains subscribed to readiness changes');
    successor.unmount();
    assert.equal(h.panelState(),'unobserved');
    assert.deepEqual(socket.sent.slice(before).map(p=>[p.command,p.requestSource,p.subscribe]),[['snapshot','demand-stop',false]]);
    assert.equal(socket.sent.at(-1).qamHadReadyCommit,true);
    assert.equal(h.sockets.length,1);assert.equal(socket.closed,false);assert.equal(h.timers.size,0);
  }finally{h.unmount();}
});
await check('a reconnect or detached root cannot report a ready QAM commit for the replacement demand',()=>{
  for(const reconnect of [false,true]){
    const h=harness({visible:true,panelNode:{isConnected:reconnect}});
    try{
      const provenance={kind:'ymcc-native',pid:123};
      h.render();h.seed({provenance});h.render();
      if(reconnect){
        assert.equal(h.panelState(),'native-ready-commit');
        h.sockets[0].close();h.fireDelay(250);
        h.seed({provenance});
        assert.equal(h.panelState(),'committed');
      }else assert.equal(h.panelState(),'unobserved');
      h.setVisible(false);h.render();
      const last=h.sockets.at(-1).sent.at(-1);
      assert.equal(last.requestSource,'demand-stop');
      assert(!Object.hasOwn(last,'qamHadReadyCommit'));
    }finally{h.unmount();}
  }
});
await check('missing Decky focus export preserves local controls and disabled semantics',()=>{
  const h=harness({visible:true,panelNode:{isConnected:true}});
  try{
    const find=n=>Array.isArray(n)?n.map(find).find(Boolean):n&&typeof n==='object'?
      n.props?.fallbackFocus??find(n.children):undefined;
    const fallback=find(h.render());assert.equal(typeof fallback,'function');
    const ref={current:null};let clicks=0,cancels=0;
    const activate=()=>{clicks++;};
    const disabled=fallback({focusable:false,onActivate:activate},ref);
    assert.equal(disabled.type,'button');assert.equal(disabled.props.disabled,true);
    const option=fallback({role:'option',focusable:true,preferredFocus:true,onActivate:activate},ref);
    assert.equal(option.type,'button');assert.equal(option.props.type,'button');assert.equal(option.props.disabled,false);
    assert.equal(option.props.ref,ref);assert.equal(option.props.role,'option');
    assert(!('preferredFocus' in option.props));assert(!('onActivate' in option.props));
    option.props.onClick();assert.equal(clicks,1);
    const group=fallback({focusable:false,'flow-children':'row',onCancel:()=>{cancels++;}},ref);
    assert.equal(group.type,'div');assert(!('flow-children' in group.props));
    group.props.onKeyDown({key:'Escape',defaultPrevented:true});assert.equal(cancels,0);
    group.props.onKeyDown({key:'Escape'});assert.equal(cancels,1);
  }finally{h.unmount();}
});
await check('short QAM demand retains a previous native commit only in its own stop diagnostic',async()=>{
  const h=harness({visible:true,panelNode:{isConnected:true}});
  try{
    const provenance={kind:'ymcc-native',pid:123};
    h.render();h.seed({provenance});h.render();
    const [s]=h.sockets;
    assert.equal(h.panelState(),'native-ready-commit');
    const before=s.sent.length;
    h.setVisible(false);h.render();
    assert.equal(h.panelState(),'unobserved');
    assert.equal(s.sent.length,before+1);
    assert.equal(s.sent.at(-1).requestSource,'demand-stop');
    assert.equal(s.sent.at(-1).qamHadReadyCommit,true);
    h.setVisible(true);h.render();
    assert.equal(h.panelState(),'committed');
    h.setVisible(false);h.render();
    assert.equal(s.sent.at(-1).requestSource,'demand-stop');
    assert.equal(s.sent.filter(p=>Object.hasOwn(p,'qamHadReadyCommit')).length,1);
    assert.equal(h.timers.size,0);
  }finally{h.unmount();}
});
await check('verified hidden connection does not imply a QAM commit before or after visible demand',async()=>{
  const h=harness({panelNode:{isConnected:true}});let completed=0;
  const mode=h.steamModeReader(fs.readFileSync(path.join(root,'native/steam_live.js'),'utf8'),{backendOpen:true});
  async function observePanel(state){
    const reply=await mode.read();
    assert.equal(reply.ok,true);
    assert.equal(reply.deckyBackendConnected,true);
    assert.equal(reply.deckyHooksInstalled,true);
    assert.equal(reply.deckyClientConnected,true);
    assert.equal(reply.deckyClientVerified,true);
    assert.equal(reply.deckyQamPanelState,state);
  }
  try{
    h.events.set('ymcc-decky-connection-result',()=>{completed++;});
    h.render();assert.equal(h.sockets.length,1);const s=h.sockets[0];s.emit('open',{});
    settleConnectionProbe(s);
    await new Promise(setImmediate);assert.equal(completed,1);
    assert.deepEqual(s.sent.map(p=>p.requestSource),['socket-open-probe','demand-stop']);assert.equal(s.sent[1].subscribe,false);
    assert.equal(s.closed,false);assert.equal(h.timers.size,0);assert.equal(h.navCalls(),0);assert.equal(h.documentListeners(),0);
    assert.deepEqual(h.connectCalls,[{version:2,name:'ymcc-sidebar'}]);
    await observePanel('unobserved');
    h.setVisible(true);h.render();
    await observePanel('committed');
    h.seed({revision:2,provenance:{kind:'ymcc-native',pid:123}});
    await observePanel('committed');
    h.render();await observePanel('native-ready-commit');
    h.setVisible(false);h.render();await observePanel('unobserved');
    assert.deepEqual(s.sent.map(p=>[p.command,p.requestSource,p.subscribe]),[
      ['snapshot','socket-open-probe',undefined],['snapshot','demand-stop',false],
      ['snapshot','demand-start',undefined],['snapshot','demand-stop',false],
    ]);
    assert.equal(h.sockets.length,1);assert.equal(s.closed,false);assert.equal(h.timers.size,0);
  }finally{h.events.delete('ymcc-decky-connection-result');h.unmount();}
  assert.equal(h.sockets[0].closed,true);assert.equal(h.timers.size,0);
});
await check('wake recheck needs a fresh native generation and its own visible panel commit',async()=>{
  let now=0,completed=0;
  const h=harness({now:()=>now,panelNode:{isConnected:true}});
  const mode=h.steamModeReader(fs.readFileSync(path.join(root,'native/steam_live.js'),'utf8'),{backendOpen:true});
  const provenance={kind:'ymcc-native',pid:123};
  try{
    h.events.set('ymcc-decky-connection-result',()=>{completed++;});
    const [socket]=h.sockets;socket.emit('open');
    const old=socket.sent[0].probeId,queued=[...h.timers.values()];
    now=12*3600000;
    settleConnectionProbe(socket);await new Promise(setImmediate);
    const fresh=socket.sent.at(-1).probeId;
    assert(fresh&&fresh!==old);assert.equal(completed,0);
    h.setVisible(true);h.render();
    for(let i=0;i<100;i++)h.events.get('ymcc-decky-connection-check')();
    for(const t of queued)t.action();
    assert.equal(socket.sent.length,2);assert.equal(h.sockets.length,1);
    const deliver=(probeId,generation,ready)=>socket.emit('message',{type:'snapshot',runId:'run-1',probeId,
      snapshot:{runId:'run-1',generation,revision:generation,ready,powerSource:'ac',game:null,provenance,
        fan:{enabled:false,supported:false,preset:'balanced',choices:[],canToggle:false}}});
    deliver(old,1,true);h.render();
    assert.equal((await mode.read()).deckyClientVerified,false);
    assert.equal(h.panelState(),'committed');
    deliver(fresh,2,false);await new Promise(setImmediate);h.render();
    assert.equal((await mode.read()).deckyClientVerified,true);
    assert.equal(completed,1);assert.equal(h.panelState(),'committed');
    for(const generation of [2,3,4]){
      const revision=generation*2;
      h.seed({revision,generation,ready:false,provenance});h.render();
      assert.equal(h.panelState(),'committed');
      h.seed({revision:revision+1,generation,ready:true,provenance});
      assert.equal(h.panelState(),'committed');
      h.render();assert.equal((await mode.read()).deckyQamPanelState,'native-ready-commit');
    }
    assert.equal(h.timers.size,0);assert.equal(socket.sent.length,2);
    assert(socket.sent.every(m=>m.command==='snapshot'));
  }finally{h.events.delete('ymcc-decky-connection-result');h.unmount();}
  assert.equal(h.timers.size,0);
});
await check('replaced v4 frontend cannot borrow the next opening while unload is delayed',async()=>{
  let host;
  const h=harness({onHost:value=>host=value});
  try{
    const [old]=h.sockets;old.emit('open');settleConnectionProbe(old);
    await new Promise(setImmediate);
    const sent=old.sent.length,successor={active:true};
    Object.defineProperty(host,'__YMCC_DECKY_FRONTEND__',{value:successor,configurable:true});
    for(let i=0;i<100;i++)h.events.get('ymcc-decky-connection-check')();
    assert.equal(old.sent.length,sent,'the retired plugin must not send a probe');
    assert.equal(h.timers.size,0);
  }finally{h.unmount();}
  assert.equal(host.__YMCC_DECKY_FRONTEND__?.active,true);
});
await check('an old opening reply does not complete a v4 successor check',async()=>{
  let host,completed=0;
  const h=harness({onHost:value=>host=value});
  const successor={active:true};
  try{
    h.events.set('ymcc-decky-connection-result',()=>{++completed;});
    const [old]=h.sockets;old.emit('open');
    Object.defineProperty(host,'__YMCC_DECKY_FRONTEND__',{value:successor,configurable:true});
    settleConnectionProbe(old);
    await new Promise(setImmediate);
    assert.equal(completed,0);assert.equal(h.timers.size,0);
  }finally{h.events.delete('ymcc-decky-connection-result');h.unmount();}
  assert.equal(host.__YMCC_DECKY_FRONTEND__,successor);
});
await check('native QAM event and delayed panel mount share the replacement binding without mistaking its probe for readiness',async()=>{
  const h=harness({panelNode:{isConnected:true}}),native={kind:'ymcc-native',pid:123};
  const mode=h.steamModeReader(fs.readFileSync(path.join(root,'native/steam_live.js'),'utf8'),{backendOpen:true});
  let completions=0;
  try{
    h.events.set('ymcc-decky-connection-result',()=>{completions++;});
    const [old]=h.sockets;old.emit('open');settleConnectionProbe(old);
    await new Promise(setImmediate);assert.equal(completions,1);assert.equal(h.timers.size,0);
    const before=old.sent.length;
    h.replaceBootstrap({token:'UI-TEST-REPLACEMENT'});
    h.events.get('ymcc-decky-connection-check')();
    assert.equal(old.closed,true);assert.equal(old.sent.length,before);assert.equal(h.sockets.length,2);
    const current=h.sockets[1];current.emit('open');
    const [probe]=current.sent;assert.equal(probe.requestSource,'socket-open-probe');assert.match(probe.probeId,/^probe:/);
    assert.equal((await mode.read()).deckyQamPanelState,'unobserved');
    h.setVisible(true);h.render();
    assert.equal(current.sent.length,1,'Mounting the real panel must share the in-flight probe');
    assert.equal(h.panelState(),'committed');
    const deliver=(socket,ready,revision)=>socket.emit('message',{type:'snapshot',runId:'run-1',probeId:probe.probeId,
      snapshot:{runId:'run-1',generation:1,revision,ready,powerSource:'ac',game:null,provenance:native,
        fan:{enabled:false,supported:false,preset:'balanced',choices:[],canToggle:false}}});
    deliver(old,true,2);await new Promise(setImmediate);
    assert.equal(completions,1);assert.equal((await mode.read()).deckyClientVerified,false);
    deliver(current,false,2);await new Promise(setImmediate);
    const verified=await mode.read();assert.equal(verified.deckyClientVerified,true);assert.equal(verified.deckyQamPanelState,'committed');
    assert.equal(completions,2);assert.equal(current.sent.length,1);
    h.seed({revision:3,provenance:native});assert.equal(h.panelState(),'committed');
    h.render();assert.equal((await mode.read()).deckyQamPanelState,'native-ready-commit');
    h.bootstrapEvent();assert.equal(h.sockets.length,2);assert.equal(completions,2);
    h.setVisible(false);h.render();assert.equal(h.panelState(),'unobserved');
    assert.deepEqual(current.sent.map(p=>[p.command,p.requestSource,p.subscribe]),[
      ['snapshot','socket-open-probe',undefined],['snapshot','demand-stop',false],
    ]);
    assert.equal(h.timers.size,0);
  }finally{h.events.delete('ymcc-decky-connection-result');h.unmount();}
  assert(h.sockets.every(socket=>socket.closed));assert.equal(h.timers.size,0);
});
await check('visible loader context opens the original production client once, without deprecated navigation lookup',()=>{const h=harness({visible:true});h.render();assert.equal(h.sockets.length,1);assert.equal(h.navCalls(),0);h.render();assert.equal(h.connectCalls.length,1);h.unmount();assert.equal(h.timers.size,0);});
await check('hiding loader context stops business subscription on the retained socket',()=>{const h=harness({visible:true});try{h.render();h.seed();const s=h.sockets[0];h.setVisible(false);h.render();assert.equal(s.closed,false);assert.equal(s.sent.at(-1).requestSource,'demand-stop');assert.equal(s.sent.at(-1).subscribe,false);assert.equal(h.timers.size,0);}finally{h.unmount();}});
await check('reopened layout cannot report native readiness from a prior opening',()=>{
  const node={isConnected:true},h=harness({visible:true,panelNode:node});
  const provenance={kind:'ymcc-native',pid:123};
  try{
    h.render();assert.equal(h.panelState(),'committed');
    h.seed({provenance});assert.equal(h.panelState(),'committed');
    h.render();assert.equal(h.panelState(),'native-ready-commit');
    h.setVisible(false);h.render();assert.equal(h.panelState(),'unobserved');
    assertRetainedWithoutDemand(h);
    const [socket]=h.sockets,before=socket.sent.length;
    h.setVisible(true);h.render();
    assert.equal(h.panelState(),'committed','The first reopened commit must not reuse retired business data');
    assert.deepEqual(socket.sent.slice(before).map(p=>p.requestSource),['demand-start']);
    h.seed({revision:2,provenance});h.render();assert.equal(h.panelState(),'native-ready-commit');
    node.isConnected=false;assert.equal(h.panelState(),'unobserved');
    assert(socket.sent.every(p=>p.command==='snapshot'));
  }finally{h.unmount();}
  assert.equal(h.panelState(),undefined);assert.equal(h.timers.size,0);
});
await check('hide and reopen share the pending passive reconnect and SDK connection',()=>{const h=harness({visible:true});try{h.render();h.sockets[0].close();assert.equal(h.timers.size,1);const [retry]=h.timers.keys();h.setVisible(false);h.render();h.setVisible(true);h.render();assert.deepEqual([...h.timers.keys()],[retry]);assert.equal(h.sockets.length,1);h.fireDelay(250);assert.equal(h.sockets.length,2);assert.equal(h.connectCalls.length,1);}finally{h.unmount();}});
await check('visible document cannot override hidden modern loader context',()=>{const h=harness({visible:false,navPresent:true,documentHidden:false});try{h.render();assert.equal(h.sockets.length,1);h.sockets[0].emit('open',{});assert.deepEqual(h.sockets[0].sent.map(p=>p.requestSource),['socket-open-probe']);assert.equal(h.navCalls(),0);}finally{h.unmount();}});
await check('hidden bootstrap event does not create a second socket or SDK connection',()=>{const h=harness();try{h.render();h.bootstrapEvent();assert.equal(h.sockets.length,1);assert.equal(h.connectCalls.length,1);}finally{h.unmount();}});
await check('onDismount releases bootstrap listeners and all current production-client timers/sockets',()=>{const h=harness({visible:true});h.render();h.unmount();assert.equal(h.events.size,0);assert.equal(h.timers.size,0);assert.ok(h.sockets.every(socket=>socket.closed));});
await check('shared-page unload disposes owned client, listener and deadlines even without Loader onDismount',()=>{const h=harness({visible:true});h.render();assert.equal(h.sockets.length,1);assert.equal(typeof h.events.get('pagehide'),'function');h.events.get('pagehide')();assert.equal(h.sockets[0].closed,true);assert.equal(h.timers.size,0);assert.equal(h.events.size,0);h.bootstrapEvent();h.render();assert.equal(h.sockets.length,1);h.unmount();assert.equal(h.events.size,0);});
await check('missing actual SDK init rejects module before creating a mirror listener/socket',()=>{const h=harness({apiMissing:true});assert.match(h.error?.message??'',/Failed to connect/);assert.equal(h.events.size,0);assert.equal(h.sockets.length,0);assert.equal(h.timers.size,0);});
await check('old API without context hook fails closed before listener/client admission instead of legacy fallback',()=>{const h=harness({apiOneOnly:true});assert.match(h.error?.message??'',/API.*2|QAM.*hook|可见性/);assert.equal(h.events.size,0);assert.equal(h.sockets.length,0);assert.equal(h.timers.size,0);assert.deepEqual(h.connectCalls.map(call=>call.version),[2,1]);});
function widgets(tree,result=[]){if(Array.isArray(tree))for(const child of tree)widgets(child,result);else if(tree&&typeof tree==='object'){if(tree.type==='SliderField'||tree.type==='DropdownItem'||tree.type?.name==='AnchoredDropdown')result.push(tree);widgets(tree.children,result);}return result;}
const fanSlider=tree=>widgets(tree).find(w=>w.type==='SliderField'&&w.props.min===0&&w.props.max===3);
const handDropdown=tree=>widgets(tree).find(w=>w.type?.name==='AnchoredDropdown'&&w.props.rgOptions?.some(option=>option.data==='elite'));
function assertRetainedWithoutDemand(h){const [socket]=h.sockets;assert.equal(h.sockets.length,1);assert.equal(socket.closed,false);assert.equal(socket.sent.at(-1).requestSource,'demand-stop');assert.equal(socket.sent.at(-1).subscribe,false);assert.equal(h.timers.size,0);}
await check('visible fan slider sends exactly one debounced choice without a modal lease',()=>{const h=harness({visible:true});try{h.render();h.seed();const control=fanSlider(h.render());assert.equal(control.props.disabled,false);assert.equal(control.props.onMenuWillOpen,undefined);control.props.onChange(1);assert.equal(h.sockets[0].sent.at(-1).command,'snapshot');h.fireDelay(2000);assert.deepEqual(h.sockets[0].sent.filter(p=>p.command!=='snapshot').map(p=>[p.command,p.args]),[['fan.setChoice',{choice:'soft'}]]);assert.equal(h.sockets.length,1);assert.equal([...h.timers.values()].some(t=>t.delay===45000),false);}finally{h.unmount();}});
await check('hiding QAM with no pending slider intent drops demand without a modal deadline',()=>{const h=harness({visible:true});try{h.render();h.seed();assert(fanSlider(h.render()));h.setVisible(false);h.render();assertRetainedWithoutDemand(h);h.fireDelay(45000);assertRetainedWithoutDemand(h);}finally{h.unmount();}});
await check('late hidden slider callback cannot mutate a hidden client or reconnect it',async()=>{const h=harness({visible:true});try{h.render();h.seed();const control=fanSlider(h.render());h.setVisible(false);h.render();assertRetainedWithoutDemand(h);const count=h.sockets[0].sent.length;control.props.onChange(1);h.fireDelay(2000);await new Promise(setImmediate);assert.equal(h.sockets[0].sent.length,count);assertRetainedWithoutDemand(h);}finally{h.unmount();}});
await check('hiding QAM releases hand dropdown demand and rejects stale selection',async()=>{const h=harness({visible:true});try{h.render();h.seed();handDropdown(h.render()).props.onMenuWillOpen(()=>{});const control=handDropdown(h.render());assert.equal(control.props.opened,true);h.setVisible(false);h.render();h.render();assertRetainedWithoutDemand(h);const count=h.sockets[0].sent.length;control.props.onChange({data:'elite'});await new Promise(setImmediate);assert.equal(h.sockets[0].sent.length,count);}finally{h.unmount();}});
await check('inline hand cancel and bounded deadline release their QAM lease without polling',()=>{for(const cancel of [true,false]){const h=harness({visible:true});try{h.render();h.seed();handDropdown(h.render()).props.onMenuWillOpen(()=>{});const control=handDropdown(h.render());assert.equal(control.props.opened,true);if(cancel)control.props.onCancel();else h.fireDelay(45000);assert.equal(handDropdown(h.render()).props.opened,false);h.setVisible(false);h.render();assertRetainedWithoutDemand(h);}finally{h.unmount();}}});
await check('live QAM snapshots refresh or revoke the selected controller menu without replay',async()=>{
  for(const update of ['unrelated','locked','permission']){
    const h=harness({visible:true});
    try{
      h.render();h.seed();handDropdown(h.render()).props.onMenuWillOpen(()=>{});
      const old=handDropdown(h.render()).props;assert.equal(old.opened,true);
      const [[deadline]]=h.timers;
      assert.equal(h.timers.get(deadline).delay,45000);
      const [socket]=h.sockets,before=socket.sent.length;
      h.seed({revision:2,monitor:{enabled:false},...(update==='locked'?{virtualController:{text:'Locked',detail:'Fixture',tone:'pending',locked:true}}:update==='permission'?{actions:{fan:true,game:false}}:{})});
      const current=handDropdown(h.render()).props;
      if(update==='unrelated'){
        assert.equal(current.opened,true);assert.deepEqual([...h.timers.keys()],[deadline]);
        current.onChange({data:'elite'});
        const request=socket.sent.at(-1);
        assert.equal(request.command,'game.setField');assert.equal(request.revision,2);
        assert.deepEqual(request.args,{field:'padPersona',value:'elite'});
        old.onChange({data:'elite'});assert.deepEqual(socket.sent.slice(before),[request]);
        socket.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true,result:{applied:true}});
        await new Promise(setImmediate);
      }else{
        assert.equal(current.opened,false);assert.equal(current.disabled,true);
        old.onChange({data:'elite'});assert.equal(socket.sent.length,before);
      }
      assert.equal(handDropdown(h.render()).props.opened,false);assert.equal(h.timers.size,0);
    }finally{h.unmount();}
    assert.equal(h.timers.size,0);assert(h.sockets.every(socket=>socket.closed));
  }
});

function gyroState(enabled){return ({fields:{gyroEnabled:{value:enabled?'on':'off',supported:true,choices:[{data:'on',label:'开启'},{data:'off',label:'关闭'}]}}});}
function gyroToggles(tree,result=[]){if(Array.isArray(tree))for(const item of tree)gyroToggles(item,result);else if(tree&&typeof tree==='object'){if(tree.type==='ToggleField'&&String(tree.props.key).startsWith('gyroEnabled:'))result.push(tree);gyroToggles(tree.children,result);}return result;}
function seedGyro(h,{state=true,permission=true,enabled=true,revision=2}={}){const socket=h.sockets.at(-1);socket.emit('message',{type:'snapshot',runId:'run-1',snapshot:{powerSource:'ac',runId:'run-1',generation:1,revision,ready:true,game:null,fan:{enabled:false,supported:false,preset:'balanced',choices:[],canToggle:false},...(state?{global:gyroState(enabled)}:{}),actions:{fan:false,game:false,global:permission}}});}
await check('rendered production gyro toggle sends the formal gyro command and reflects confirmed readback',async()=>{const h=harness({visible:true});try{h.render();h.seed();seedGyro(h);const toggle=gyroToggles(h.render())[0];assert(toggle);assert.equal(toggle.props.checked,true);assert.equal(toggle.props.disabled,false);toggle.props.onChange(false);const request=h.sockets[0].sent.at(-1);assert.equal(request.command,'global.setField');assert.deepEqual(request.args,{field:'gyroEnabled',value:'off'});h.sockets[0].emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true,result:{saved:true,applied:true}});for(let i=0;i<10;i++)await Promise.resolve();seedGyro(h,{enabled:false,revision:3});assert.equal(gyroToggles(h.render())[0].props.checked,false);assert.equal(h.sockets[0].sent.filter(p=>p.command==='global.setField').length,1);}finally{h.unmount();}});
await check('rendered gyro switch stays unavailable when the host lacks state or admission',()=>{for(const mode of ['state','permission']){const h=harness({visible:true});try{h.render();h.seed();seedGyro(h,{state:mode!=='state',permission:mode!=='permission'});const toggle=gyroToggles(h.render())[0];assert(toggle);assert.equal(toggle.props.disabled,true);const before=h.sockets[0].sent.length;toggle.props.onChange(false);assert.equal(h.sockets[0].sent.length,before);}finally{h.unmount();}}});
await check('a stale gyro callback cannot save preferences after QAM is hidden',async()=>{const h=harness({visible:true});try{h.render();h.seed();seedGyro(h);const toggle=gyroToggles(h.render())[0];h.setVisible(false);h.render();const before=h.sockets[0].sent.length;toggle.props.onChange(false);for(let i=0;i<10;i++)await Promise.resolve();assert.equal(h.sockets[0].sent.length,before);assert.equal(h.sockets.length,1);assert.equal(h.timers.size,0);}finally{h.unmount();}});
await check('visible QAM waits for gyro readback after a late write receipt',async()=>{
  let now=0;
  const h=harness({visible:true,now:()=>now,panelNode:{isConnected:true}});
  const provenance={kind:'ymcc-native',pid:123},actions={fan:false,game:false,global:true};
  try{
    h.render();h.seed({game:null,global:gyroState(true),actions,provenance});
    const toggle=gyroToggles(h.render())[0];
    assert.equal(toggle.props.checked,true);assert.equal(toggle.props.disabled,false);
    assert.equal(h.panelState(),'native-ready-commit');
    toggle.props.onChange(false);
    const [socket]=h.sockets,request=socket.sent.at(-1),[deadline]=h.timers.values();
    assert.equal(request.command,'global.setField');assert.equal(deadline.delay,4000);
    assert.equal(gyroToggles(h.render())[0].props.disabled,true);
    now=4000;
    const late={type:'reply',runId:'run-1',id:request.id,ok:true,result:{saved:true,applied:true}};
    socket.emit('message',late);
    await new Promise(setImmediate);
    const waiting=h.render();
    assert.equal(gyroToggles(waiting)[0].props.disabled,true);
    assert.match(JSON.stringify(waiting),/结果未确认/);
    assert.equal(h.panelState(),'committed');
    assert.equal(socket.sent.at(-1).requestSource,'operation-timeout');
    assert.deepEqual([...h.timers.values()].map(t=>t.delay),[15000]);
    deadline.action();socket.emit('message',late);
    assert.equal(socket.sent.filter(p=>p.requestSource==='operation-timeout').length,1);
    h.seed({revision:2,game:null,global:gyroState(false),actions,provenance});
    const refreshed=gyroToggles(h.render())[0];
    assert.equal(refreshed.props.checked,false);assert.equal(refreshed.props.disabled,false);
    assert.equal(h.panelState(),'native-ready-commit');
    assert.deepEqual(socket.sent.filter(p=>p.command!=='snapshot'),[request]);
    assert.equal(socket.closed,false);assert.equal(h.timers.size,0);
  }finally{h.unmount();}
  assert(h.sockets.every(socket=>socket.closed));assert.equal(h.timers.size,0);
});
await check('hidden QAM settles or loses one pending gyro write without replay on reopen',async()=>{
  for(const outcome of ['success','declined','timeout','disconnect']){
    const h=harness({visible:true,panelNode:{isConnected:true}});
    const provenance={kind:'ymcc-native',pid:123},actions={fan:false,game:false,global:true};
    const ok=outcome==='success',disconnected=outcome==='disconnect';
    try{
      h.render();h.seed({game:null,global:gyroState(true),actions,provenance});
      const toggle=gyroToggles(h.render())[0];assert.equal(toggle.props.disabled,false);assert.equal(h.panelState(),'native-ready-commit');
      toggle.props.onChange(false);
      const [socket]=h.sockets,request=socket.sent.at(-1);
      assert.equal(request.command,'global.setField');assert.deepEqual(request.args,{field:'gyroEnabled',value:'off'});
      const sent=socket.sent.length;
      h.setVisible(false);h.render();assert.equal(h.panelState(),'unobserved');
      assert.equal(socket.sent.length,sent,'The pending write still owns business demand');
      socket.emit('message',{type:'reply',runId:'run-1',id:request.id+'-other',ok:true});
      toggle.props.onChange(false);assert.equal(socket.sent.length,sent);
      if(disconnected)socket.close();
      else if(outcome==='timeout')h.fireDelay(4000);
      else socket.emit('message',{type:'reply',runId:'run-1',id:request.id,ok,...(ok?{result:{saved:true,applied:true}}:{error:'fixture declined'})});
      await new Promise(setImmediate);
      if(disconnected){
        assert.equal(socket.closed,true);assert.equal(socket.sent.length,sent);
        assert.deepEqual([...h.timers.values()].map(t=>t.delay),[250]);
      }else{
        assertRetainedWithoutDemand(h);
        assert.deepEqual(socket.sent.slice(sent).map(p=>p.requestSource),['demand-stop']);
      }
      const before=socket.sent.length;
      h.setVisible(true);
      const reopened=gyroToggles(h.render())[0];assert.equal(reopened.props.disabled,true);assert.equal(h.panelState(),'committed');
      if(disconnected){
        assert.equal(h.sockets.length,1);h.fireDelay(250);
        assert.equal(h.sockets.length,2);h.sockets[1].emit('open',{});
        assert.deepEqual(h.sockets[1].sent.map(p=>p.requestSource),['socket-open']);
      }else assert.deepEqual(socket.sent.slice(before).map(p=>p.requestSource),['demand-start']);
      if(outcome==='timeout'||disconnected){
        socket.emit('message',{type:'reply',runId:'run-1',id:request.id,ok:true,result:{saved:true,applied:true}});
        assert.equal(gyroToggles(h.render())[0].props.disabled,true);assert.equal(h.panelState(),'committed');
      }
      h.seed({revision:2,game:null,global:gyroState(!ok),actions,provenance});
      const refreshed=gyroToggles(h.render())[0];assert.equal(refreshed.props.checked,!ok);assert.equal(refreshed.props.disabled,false);
      assert.equal(h.panelState(),'native-ready-commit');
      toggle.props.onChange(false);await new Promise(setImmediate);
      assert.deepEqual(h.sockets.flatMap(s=>s.sent.filter(p=>p.command!=='snapshot')),[request]);
      assert.equal(h.sockets.length,disconnected?2:1);assert.equal(h.timers.size,0);
    }finally{h.unmount();}
    assert(h.sockets.every(s=>s.closed));assert.equal(h.timers.size,0);
  }
});
const report={project:'YMCC 控制台',stage:'Mainline19',cases:cases.length,results:cases,exactCachedApiVersion:'1.1.3',exactCachedUiVersion:'4.12.1',actualLoaderContextHookExecuted:true,actualProductionBundledPluginClientExecuted:true,inertReact:true,inertSocketAndClock:true,actualSteam:false,actualDflWidgets:false,layoutMeasured:false,realConfigWrites:0,physicalHardwareWrites:0,newRuntimePolling:0,normalSdkConnectsPerModule:1,deprecatedDocumentVisibilityListeners:0,legacyHookSha256};
console.log(JSON.stringify(report));
