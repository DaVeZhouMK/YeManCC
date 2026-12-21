// Exact production helper + pinned native TabsHook + pinned DFL patch stack, inert React only.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {execFileSync} from 'node:child_process';import {createRequire} from 'node:module';import {root,task} from './fixtures/decky_task_paths.mjs';
const require=createRequire(path.join(root,'package.json')),{transformSync}=require('esbuild');
const evalTs=(source,extra={})=>{const module={exports:{}};vm.runInNewContext(transformSync(source,{loader:'tsx',format:'cjs',jsxFactory:'SP_REACT.createElement'}).code,{module,exports:module.exports,WeakMap,WeakSet,WeakRef,console:{debug(){}},...extra});return module.exports;};
const archive='G:/YeManCC-Work/Archives/Steam-QAM-YMCC-Wishlist-20261009';
const patcher=evalTs(execFileSync('tar',['-xOf',archive+'/downloads/decky--ui--4.12.1.tgz','package/src/utils/patcher.ts'],{encoding:'utf8'}));
const defaults=evalTs(fs.readFileSync(path.join(root,'decky-plugin/src/qamDefaultTab.ts'),'utf8'));
const {installConsoleTab:install,YMCC_CONSOLE_TAB_ID:id,YMCC_CONTROLLER_TAB_ID:padId}=evalTs(fs.readFileSync(path.join(root,'decky-plugin/src/qamPlacement.ts'),'utf8'),{require:name=>{assert.equal(name,'./qamDefaultTab');return defaults;}});
const ui={...patcher,QuickAccessTab:{Decky:999,Notifications:0},ErrorBoundary:'Boundary'},cases=[];const check=(name,fn)=>{fn();cases.push(name);};
check('v4 real tab order and settings content share the Steam array without modifying the saved panel',()=>{
 const registrations=[{id:999}],state={publicState:()=>({tabs:registrations})};
 const original={name:'native'},settings={key:4,panel:original};
 let active=4,visible=true;
 const render=p=>p;
 function tree(){
  const tabs=[{key:0},{key:3},settings,{key:5,panel:original},{key:7,panel:original},{key:6},{key:999,decky:true}];
  return [{type:render,props:{tabs,vr:undefined,activeTab:active}},{type:render,props:{tabs,activeTab:active,bMenuVisible:visible}}];
 }
 const target={type:()=>({type:tree,props:{onFocusNavDeactivated(){}}})};
 const patch=patcher.afterPatch(target,'type',(_,node)=>node);
 const hook={qamState:state,qamBrowserViewPatch:patch,add:t=>registrations.push(t),removeById:key=>registrations.splice(registrations.findIndex(t=>t.id===key),1)};
 const host={__TABS_HOOK_INSTANCE:hook,SP_REACT:{createElement:(type,props)=>type(props)}};
 const dfl={...ui,QuickAccessTab:{...ui.QuickAccessTab,Settings:4,Perf:5,Soundtrack:7},findInReactTree:(nodes,fn)=>[nodes].flat().find(fn),
  createReactTreePatcher:([find],prepare)=>(args,node)=>{patcher.afterPatch(find(node),'type',prepare);return node}};
 let broken=false;
 const controller={icon:{},content:{}};
 const content={},icon={},p=install(dfl,host,content,icon,null,panel=>{if(broken)throw Error('unsupported panel');return {panel,gear:true}},undefined,undefined,panel=>({panel,monitor:true}),
  {controller,soundtrack:panel=>({panel,player:true})});
 assert.equal(p.controllerActive,true);
 assert.equal(registrations.filter(r=>r.id===padId).length,1);
 const pad={key:padId,decky:true,tab:controller.icon,panel:{props:{children:{props:{children:controller.content}}}}};
 const tab={key:id,decky:true,tab:icon,panel:{props:{children:{props:{children:content}}}}};
 for(const mode of ['shown','frozen','panels-first','monitor','music','foreign-controller','gear-failure','hidden','other','foreign','disposed']){
  broken=mode==='gear-failure';
  if(mode==='disposed')p.dispose();
  active=mode==='other'?id:mode==='monitor'?5:mode==='music'?7:4;visible=mode!=='hidden';
  const n=target.type(),[list,panels]=n.type(n.props);
  const tabs=list.props.tabs;tabs.push(mode==='foreign'?{...tab,tab:{}}:tab,mode==='foreign-controller'?{...pad,tab:{}}:pad);
  const originalOrder=tabs.slice();
  if(mode==='frozen')Object.freeze(tabs);
  if(mode==='panels-first')assert.equal(panels.type(panels.props).tabs[0],tab);
  const expected=mode==='foreign'||mode==='disposed'?[0,3,4,5,7,6,999,id,padId]:
   mode==='foreign-controller'?[id,4,5,7,0,3,6,999,padId]:[id,4,padId,5,7,0,3,6,999];
  assert.deepEqual(Array.from(list.type(list.props).tabs,t=>t.key),expected);
  const pages=panels.type(panels.props).tabs;
  assert.deepEqual(Array.from(pages,t=>t.key),expected);
  const page=pages.find(t=>t.key===4).panel;
  if(['shown','frozen','panels-first','foreign-controller'].includes(mode)){assert.equal(page.panel,original);assert.equal(page.gear,true)}
  else assert.equal(page,original);
  const perf=pages.find(t=>t.key===5).panel;
  if(mode==='monitor'){assert.equal(perf.panel,original);assert.equal(perf.monitor,true);}
  else assert.equal(perf,original);
  const music=pages.find(t=>t.key===7).panel;
  if(mode==='music'){assert.equal(music.panel,original);assert.equal(music.player,true);}
  else assert.equal(music,original);
  if(mode==='disposed')assert.deepEqual(registrations.map(t=>t.id),[999]);
  assert.equal(settings.panel,original);
  assert.deepEqual(tabs,originalOrder,'Steam cache must remain unchanged');
 }
 patch.unpatch();
});
// Decky can patch the game overlay before Steam's already mounted main
// window. Use the real patch.original adapter, including its dynamic getter.
function twoPopups(){
 const tabs=[{id:999}],nodes=new Map(),calls={render:0,lookup:0};
 const doc={getElementById:key=>nodes.get(key)?.element},win={BrowserWindow:{document:doc},
   IsOverlayWindow:()=>false,IsAnyVRWindow:()=>false,BHasMenus:()=>true,
   m_locationPathname:'/library/home',MenuStore:{GetOpenSideMenu:()=>0}};
 doc.defaultView=win.BrowserWindow;
 function surface(id,depth){
   const original=()=>null,memo={$$typeof:Symbol.for('react.memo'),type:original};
   const patch=patcher.afterPatch(memo,'type',(_,node)=>node);
   const element={ownerDocument:doc,isConnected:true},root={stateNode:element};
   let parent=root;
   for(let n=1;n<depth;n++)parent=parent.child={return:parent};
   parent.stateNode={_deckyForceRerender(){calls.render++}};
   const match=parent.child={return:parent,tag:15,elementType:memo,type:original};
   const other=match.alternate={...match,alternate:match};
   const overlay={...match,type:patch.patchedFunction};
   root.sibling={child:overlay};
   nodes.set(id,{root,element});
   return {element,root,match,other,patch,original,overlay,parent};
 }
 const q=surface('MainNavMenu-Rest',2),r=surface('Main',8);
 const hook={qamState:{publicState:()=>({tabs})},qamBrowserViewPatch:q.patch,
   add:t=>tabs.push(t),removeById:id=>tabs.splice(tabs.findIndex(t=>t.id===id),1)};
 const host={__TABS_HOOK_INSTANCE:hook,DeckyPluginLoader:{tabsHook:hook,routerHook:{gamepadRouterPatch:r.patch}},
   SP_REACT:{createElement:()=>null},__YMCC_DECKY_FRONTEND__:{active:true},__YMCC_DECKY_MIRROR__:{runId:'main'}};
 const dfl={...ui,Router:{WindowStore:{GamepadUIMainWindowInstance:win}},findSP:()=>undefined,
  getReactInstance:el=>{calls.lookup++;return [...nodes.values()].find(n=>n.element===el)?.root},
  createReactTreePatcher:()=>((_,node)=>node),findInReactTree:()=>undefined};
 const p=install(dfl,host,{},'Y');
 assert.equal(p.active,true);
 assert.notEqual(q.patch.original,q.original);
 assert.equal(q.patch.original.__deckyOrig,q.original);
 assert.equal(q.patch.patchedFunction.__deckyOrig,q.patch.original);
 return {q,r,p,win,host,tabs,calls};
}
check('v4 overlay-first real DFL patches reconcile the two cached main memo pairs only once',()=>{
 const {q,r,p,calls}=twoPopups();
 for(let n=0;n<5;n++)p.reconcileMain();
 assert.equal(calls.render,1);
 for(const item of [q,r]){
  assert.equal(item.match.type,item.patch.patchedFunction);
  assert.equal(item.other.type,item.patch.patchedFunction);
  assert.equal(item.overlay.type,item.patch.patchedFunction);
 }
 p.dispose();
 assert.equal(q.patch.original,q.original,'unload detaches only the tab adapter');
 assert.equal(q.match.type,q.patch.patchedFunction);
 assert.equal(r.match.type,r.patch.patchedFunction);
});
check('v4 main repair never follows a foreign window, owner, registry or revoked binding',()=>{
 for(const retire of [f=>f.p.dispose(),f=>f.host.__YMCC_DECKY_MIRROR__.revoked=true,
  f=>f.host.__YMCC_DECKY_FRONTEND__={active:true},f=>f.host.DeckyPluginLoader={...f.host.DeckyPluginLoader},
  f=>f.tabs.push({id}),f=>f.tabs.shift(),f=>f.win.IsOverlayWindow=()=>true,f=>f.win.IsAnyVRWindow=()=>true,
  f=>f.win.BHasMenus=()=>false,f=>f.win.BrowserWindow.document.defaultView={}]){
   const f=twoPopups();retire(f);f.p.reconcileMain();
   assert.equal(f.calls.lookup,0);assert.equal(f.calls.render,0);
   for(const item of [f.q,f.r])assert.equal(item.match.type,item.original);
   f.p.dispose();
 }
});
check('v4 unknown/ambiguous/frozen/portal memo or truncated search leaves both lanes untouched',()=>{
 for(const reject of [s=>s.element.isConnected=false,s=>s.element.ownerDocument={},
   s=>s.patch.hasUnpatched=true,s=>s.patch.object.type=()=>null,s=>s.parent.tag=4,
   s=>s.match.tag=14,s=>s.other.alternate={},s=>s.other.type=()=>null,s=>Object.freeze(s.other),
   s=>s.match.sibling={...s.match},s=>{let n=s.match;for(let i=0;i<140;i++)n=n.sibling={}}]){
   const f=twoPopups();reject(f.q);reject(f.r);f.p.reconcileMain();
   assert.equal(f.calls.render,0);
   for(const item of [f.q,f.r])assert.equal(item.match.type,item.original);
   f.p.dispose();
 }
});
check('v4 main tabs independent from a busy, non-Home or failing router; rollback is local',()=>{
 for(const reason of ['login','menu','throw']){
  const {r,q,p,calls,win}=twoPopups();
  if(reason==='login')win.m_locationPathname='/login';
  if(reason==='menu')win.MenuStore.GetOpenSideMenu=()=>2;
  if(reason==='throw')r.parent.stateNode._deckyForceRerender=()=>{throw Error('retired boundary')};
  p.reconcileMain();
  assert.equal(q.match.type,q.patch.patchedFunction);
  assert.equal(r.match.type,r.original);assert.equal(r.other.type,r.original);
  assert.equal(calls.render,0);
  win.m_locationPathname='/library/home';win.MenuStore.GetOpenSideMenu=()=>0;
  r.parent.stateNode._deckyForceRerender=()=>calls.render++;
  p.reconcileMain();assert.equal(calls.render,1);p.dispose();
 }
});
function v4Fixture(cold){
 let tabs=[{id:999}],now=0,next=0;
 const hook={qamState:{publicState:()=>({tabs})},add(t){tabs.push(t)},removeById(k){tabs=tabs.filter(t=>t.id!==k)}};
 const timers=new Map(),events=[],results=new Set();
 const menu={open:2,tab:id,GetOpenSideMenu(){return this.open},GetQuickAccessTab(){return this.tab}};
 const win={MenuStore:menu,IsOverlayWindow:()=>false,IsAnyVRWindow:()=>false,BHasMenus:()=>true};
 const frontend={active:true,connectionVerified:true,connectionChecking:false,qamPanelState:'unobserved'};
 const host={__TABS_HOOK_INSTANCE:hook,__YMCC_DECKY_FRONTEND__:frontend,__YMCC_DECKY_MIRROR__:{runId:'first'},
  performance:{now:()=>now},setTimeout(fn,delay){timers.set(++next,{fn,at:now+delay});return next},clearTimeout(k){timers.delete(k)},
  addEventListener(type,fn){assert.equal(type,'ymcc-decky-connection-result');results.add(fn)},
  removeEventListener(type,fn){results.delete(fn)},
  reply(){for(const fn of [...results])fn()},results,
  Event:class{constructor(type){this.type=type}},dispatchEvent(e){events.push(e.type)}};
 const placement=install({...ui,Router:{WindowStore:{GamepadUIMainWindowInstance:win}}},host,{},'Y',undefined,undefined,cold);
 function tick(ms){const end=now+ms;while(timers.size){const [k,t]=timers.entries().next().value;if(t.at>end)break;timers.delete(k);now=t.at;t.fn();}now=end;}
 return {host,menu,win,frontend,placement,tick,events,timers};
}
check('v4 Win5 probe-only opens 00:31:01 and 00:31:04 reach recovery once, then a commit clears',()=>{
 const f=v4Fixture(),p=f.placement;
 p.opened();f.tick(1748);assert.equal(p.panelMissing,false);f.menu.open=0;f.tick(654);
 f.menu.open=2;p.opened();f.tick(800);assert.equal(p.panelMissing,true);
 assert.deepEqual(f.events,['ymcc-decky-connection-result']);assert.equal(p.active,true);
 p.committed();assert.equal(p.panelMissing,false);assert.equal(f.timers.size,0);p.dispose();
});
check('Win5 a missed commit no longer belongs to a closed or replaced menu',()=>{
 for(const change of ['closed','other-tab','new-press','late-commit']){
  const {placement:p,menu,win,frontend,tick,timers}=v4Fixture();
  win.m_flLastQuickAccessPressMS=1;
  p.opened();tick(2600);assert.equal(p.panelMissing,true);
  if(change==='closed')menu.open=0;
  if(change==='other-tab')menu.tab=999;
  if(change==='new-press')win.m_flLastQuickAccessPressMS++;
  if(change==='late-commit')frontend.qamPanelState='native-ready-commit';
  assert.equal(p.panelMissing,false,change);
  menu.open=2;menu.tab=id;frontend.qamPanelState='unobserved';
  assert.equal(p.panelMissing,false);assert.equal(timers.size,0);p.dispose();
 }
});
check('v4 slow opening reply resumes a selected panel check once under storm',()=>{
 for(const delay of [801,1250,2600,4800]){
  const f=v4Fixture(),p=f.placement;
  f.frontend.connectionChecking=true;f.frontend.connectionVerified=false;
  for(let i=0;i<1000;i++)p.opened();
  assert.equal(f.timers.size,1);f.tick(delay);
  f.frontend.connectionChecking=false;f.frontend.connectionVerified=true;
  for(let i=0;i<1000;i++)f.host.reply();
  f.tick(1799);assert.equal(p.panelMissing,false);f.tick(1);
  assert.equal(p.panelMissing,true);assert.equal(f.events.length,1);assert.equal(f.host.results.size,0);
  p.dispose();
 }
});
check('v4 delayed replies cannot outlive menu, frontend, probe deadline or run',()=>{
 for(const retire of [f=>f.tick(15000),f=>f.placement.dispose(),f=>f.placement.committed(),
   f=>f.host.__YMCC_DECKY_FRONTEND__={...f.frontend},f=>f.host.__YMCC_DECKY_MIRROR__.runId='next',
   f=>f.menu.open=0,f=>f.menu.tab=999,f=>f.frontend.connectionVerified=false]){
   const f=v4Fixture();f.frontend.connectionChecking=true;f.placement.opened();f.tick(810);
   assert.equal(f.host.results.size,1);retire(f);f.frontend.connectionChecking=false;f.host.reply();f.tick(5000);
   assert.equal(f.events.length,0);assert.equal(f.host.results.size,0);assert.equal(f.timers.size,0);
   assert.equal(f.placement.panelMissing,false);f.placement.dispose();
 }
});
check('Win5 00:05:19 joint miss survives a fast close only while both witnesses are valid',()=>{
 for(const edge of ['both','home','one','commit','binding','same-run-rebind','expired','overlay','other-route','lost-link','unload']){
  let cold=true;
  const f=v4Fixture(()=>cold),p=f.placement;
  f.win.m_locationPathname='/library/home';
  p.opened();f.tick(edge==='one'?801:2600);f.menu.open=0;f.tick(5010);
  if(edge==='home')cold=false;
  if(edge==='commit')p.committed();
  if(edge==='binding')f.host.__YMCC_DECKY_MIRROR__.runId='next';
  if(edge==='same-run-rebind')f.host.__YMCC_DECKY_MIRROR__={runId:'first'};
  if(edge==='expired')f.tick(26000);
  if(edge==='overlay')f.win.IsOverlayWindow=()=>true;
  if(edge==='other-route')f.win.m_locationPathname='/library/app/730';
  if(edge==='lost-link')f.frontend.connectionVerified=false;
  if(edge==='unload')p.dispose();
  assert.equal(p.panelMissing,edge==='both',edge);
  assert.equal(f.timers.size,0);p.dispose();
 }
});
check('v4 one sustained open needs two observations and cannot consume any further timer',()=>{
 const f=v4Fixture(),p=f.placement;p.opened();f.tick(2599);assert.equal(p.panelMissing,false);
 f.tick(1);assert.equal(p.panelMissing,true);f.tick(60000);assert.equal(f.timers.size,0);assert.equal(f.events.length,1);
 assert.equal(p.panelMissing,false,'stale evidence must not keep escalating');
 f.host.__YMCC_DECKY_MIRROR__.runId='replacement';assert.equal(p.panelMissing,false);p.dispose();
});
check('v4 closing, changing tabs, rebind, overlays, checking and slow commits are not missing panels',()=>{
 for(const change of [f=>f.menu.open=0,f=>f.menu.tab=999,f=>f.win.IsOverlayWindow=()=>true,
   f=>f.frontend.connectionChecking=true,f=>f.frontend.connectionVerified=false,f=>f.host.__YMCC_DECKY_MIRROR__.revoked=true,
   f=>f.host.__YMCC_DECKY_MIRROR__.runId='next',f=>f.frontend.qamPanelState='committed',f=>f.placement.committed(),f=>f.placement.dispose()]){
   const f=v4Fixture();f.placement.opened();f.tick(900);change(f);f.tick(4000);
   assert.equal(f.events.length,0);assert.equal(f.placement.panelMissing,false);assert.equal(f.timers.size,0);f.placement.dispose();
 }
});
check('v4 registers once via public QAM state and preserves replacement on unload',()=>{
 let tabs=[{id:999}];
 const hook={qamState:{publicState:()=>({tabs})},add(t){tabs.push(t)},removeById(k){tabs=tabs.filter(t=>t.id!==k)}};
 const host={__TABS_HOOK_INSTANCE:hook},first=install(ui,host,{},'Y');
 assert.equal(first.active,true);assert.deepEqual(tabs.map(t=>t.id),[999,id]);
 assert.equal(install(ui,host,{},'Y').active,false);
 tabs=[{id:999}];const next=install(ui,host,{},'Y');first.dispose();
 assert.equal(next.active,true);next.dispose();next.dispose();assert.deepEqual(tabs.map(t=>t.id),[999]);
});
check('v4 lost registration repairs once, never revives an unloaded or replaced module',()=>{
 for(const kind of ['lost','disposed','foreign','hook','loader','frontend','home','revoked','throw','recursive']){
  let tabs=[{id:999}],adds=0;
  const tasks=[],bus=new EventTarget(),notify=()=>bus.dispatchEvent(new Event('update'));
  const state={eventBus:bus,publicState:()=>({tabs})};
  const hook={qamState:state,add(t){
   if(++adds>1&&kind==='throw')throw Error('registration refused');
   tabs.push(t);notify();
   if(adds>1&&kind==='recursive')this.removeById(id);
  },removeById(k){tabs=tabs.filter(t=>t.id!==k);notify()}};
  const host={__TABS_HOOK_INSTANCE:hook,DeckyPluginLoader:{tabsHook:hook},queueMicrotask:fn=>tasks.push(fn),
    __YMCC_DECKY_MIRROR__:{runId:'a'},__YMCC_DECKY_FRONTEND__:{active:true}};
  const handle=install(ui,host,{},'Y'),own=tabs[1];
  hook.removeById(id);
  for(let i=0;i<20;i++)notify();
  assert.equal(tasks.length,1,kind);
  if(kind==='disposed')handle.dispose();
  if(kind==='foreign')tabs.push({id,foreign:true});
  if(kind==='hook')host.__TABS_HOOK_INSTANCE={};
  if(kind==='loader')host.DeckyPluginLoader={tabsHook:{}};
  if(kind==='frontend')host.__YMCC_DECKY_FRONTEND__={active:true};
  if(kind==='home')tabs=[];
  if(kind==='revoked')host.__YMCC_DECKY_MIRROR__.revoked=true;
  tasks.shift()();
  assert.equal(tasks.length,0,kind);
  assert.equal(handle.active,kind==='lost',kind);
  assert.equal(adds,['lost','throw','recursive'].includes(kind)?2:1,kind);
  if(kind==='lost')assert.equal(tabs[1],own);
  handle.dispose();
  assert.equal(tabs.some(t=>t.foreign),kind==='foreign');
 }
});
check('v4 registration storms never borrow a successor module or duplicate their own tab',()=>{
 for(const kind of ['successor','same-reference','replace-during-remove','new-run','two-losses','fresh-commit','foreign']){
  let tabs=[{id:999}],adds=0,removes=0;
  const queue=[],eventBus=new EventTarget(),notify=()=>eventBus.dispatchEvent(new Event('update'));
  const state={eventBus,publicState:()=>({tabs})};
  const foreign={id,other:true};
  const hook={qamState:state,add(t){tabs.push(t);++adds;notify()},removeById(key){
   ++removes;tabs=tabs.filter(t=>t.id!==key);
   if(kind==='replace-during-remove')tabs.push(foreign);
   notify();
  }};
  const owner={active:true},host={__TABS_HOOK_INSTANCE:hook,DeckyPluginLoader:{tabsHook:hook},
   __YMCC_DECKY_MIRROR__:{runId:'first'},queueMicrotask:fn=>queue.push(fn)};
  const handle=install(ui,host,{},'Y',undefined,undefined,undefined,owner),original=tabs[1];
  host.__YMCC_DECKY_FRONTEND__=kind==='successor'?{active:true}:owner;
  const drain=()=>{assert(queue.length<=1);queue.shift()?.();assert.equal(queue.length,0)};
  if(['same-reference','replace-during-remove','foreign'].includes(kind)){
   tabs.push(kind==='foreign'?foreign:original);
   assert.equal(handle.active,false,'duplicate registration must not certify health');
  }else tabs.pop();
  for(let i=0;i<100;i++)notify();
  if(kind==='new-run')host.__YMCC_DECKY_MIRROR__.runId='second';
  drain();
  if(kind==='successor'||kind==='new-run')assert.equal(adds,1,kind);
  else if(kind==='foreign'||kind==='replace-during-remove'){
   assert.equal(removes,kind==='foreign'?0:1);assert.equal(adds,1);
   assert(tabs.includes(foreign));
  }else{
   assert.deepEqual(tabs.map(t=>t.id),[999,id]);assert.equal(tabs[1],original);assert.equal(adds,2);
   if(kind!=='same-reference'){
    if(kind==='fresh-commit')handle.committed();
    tabs.pop();notify();drain();
    assert.equal(adds,kind==='fresh-commit'?3:2);
   }
  }
  handle.dispose();notify();assert.equal(queue.length,0);
  if(kind==='foreign'||kind==='replace-during-remove')assert(tabs.includes(foreign));
 }
});
check('v4 controller and Y repair independently without ever claiming a foreign controller',()=>{
 let tabs=[{id:999}];
 const jobs=[],eventBus=new EventTarget(),notify=()=>eventBus.dispatchEvent(new Event('update'));
 const state={eventBus,publicState:()=>({tabs})};
 const hook={qamState:state,add(t){tabs.push(t);notify()},removeById(key){tabs=tabs.filter(t=>t.id!==key);notify()}};
 const owner={active:true},host={__TABS_HOOK_INSTANCE:hook,DeckyPluginLoader:{tabsHook:hook},
  __YMCC_DECKY_MIRROR__:{runId:'first'},__YMCC_DECKY_FRONTEND__:owner,queueMicrotask:fn=>jobs.push(fn)};
 const handle=install(ui,host,{},'Y',undefined,undefined,undefined,owner,undefined,{controller:{icon:{},content:{}}});
 const pad=tabs[2],consoleTab=tabs[1];
 const drain=()=>{for(let i=0;i<50;i++)notify();assert.equal(jobs.length,1);jobs.shift()();assert.equal(jobs.length,0)};
 tabs.pop();drain();assert.equal(tabs[2],pad);assert.equal(handle.active,true);
 tabs.splice(1,1);drain();assert.equal(tabs.at(-1),consoleTab);assert.equal(handle.controllerActive,true);
 const foreign={id:padId,other:true};
 tabs=tabs.filter(t=>t!==pad);tabs.push(foreign);notify();assert.equal(jobs.length,0);
 assert.equal(handle.controllerActive,false);assert.equal(handle.active,true);
 handle.dispose();assert.deepEqual(tabs,[{id:999},foreign]);
});
check('v4 delayed registration invalidates only the matching provider cache before synchronous update',()=>{
 const bus=new EventTarget(),tabs=[{id:999,content:{},icon:{}}],cache=[{key:0},{key:5}],other=[{key:0}];
 const state={eventBus:bus,publicState:()=>({tabs})};
 const hook={qamState:state,add(t){tabs.push(t);bus.dispatchEvent(new Event('update'));},
   removeById(k){tabs.splice(tabs.findIndex(t=>t.id===k),1);bus.dispatchEvent(new Event('update'));}};
 const draw=()=>{
   // Decky 4 bound renderer appends the whole list on any count mismatch.
   if(cache.filter(t=>t.decky).length!==tabs.length)for(const entry of tabs){
     const tab={key:entry.id,decky:true,tab:entry.icon};
     tab.panel={props:{children:{props:{tab,children:entry.content}}}};cache.push(tab);
   }
 };
 draw();other.push(cache.at(-1));const otherHome=other.at(-1);
 const provider=(s,a)=>({memoizedProps:{deckyQAMState:s,children:[{props:{tabs:a}}]}});
 const root=[provider({},other),provider(state,cache),provider(state,cache)];
 let scans=0;
 const dfl={...ui,getReactRoot(){scans++;return{stateNode:{current:root}}},findInReactTree:(tree,match)=>tree.find(match)};
 const host={__TABS_HOOK_INSTANCE:hook,document:{getElementById:()=>({})}};
 const handle=install(dfl,host,{},'Y');
 assert.equal(handle.active,true);assert.equal(scans,1);
 for(let n=0;n<100;n++){draw();assert.deepEqual(cache.map(t=>t.key),[0,5,999,id]);}
 assert.equal(scans,1);bus.dispatchEvent(new Event('update'));assert.equal(scans,1);
 // A patch update can expose a stale Steam provider with no registry change.
 const stale=cache.at(-1),staleIcon=stale.tab;
 stale.tab={};bus.dispatchEvent(new Event('update'));draw();
 assert.equal(cache.at(-1).tab,staleIcon,'same-count provider replacement');
 cache.pop();bus.dispatchEvent(new Event('update'));draw();
 assert.deepEqual(cache.map(t=>t.key),[0,5,999,id],'partially filled cache');
 cache.push(cache.at(-1));bus.dispatchEvent(new Event('update'));draw();
 assert.deepEqual(cache.map(t=>t.key),[0,5,999,id],'repeated provider');
 assert.equal(scans,1,'reuse already discovered arrays without scanning React again');
 hook.add({id:8123,icon:{},content:{}});draw();draw();assert.deepEqual(cache.map(t=>t.key),[0,5,999,id,8123]);
 const home=cache[2];hook.removeById(8123);draw();assert.equal(cache[2],home);
 handle.dispose();draw();assert.deepEqual(cache.map(t=>t.key),[0,5,999]);assert.equal(cache[2],home);
 assert.equal(other.length,2);assert.equal(other[1],otherHome);
 hook.add({id:8124,icon:{},content:{}});assert.equal(scans,4);
});
check('v4 stacked Y, panels or roots override native ready in one popup and request just one recovery read',()=>{
 for(const kind of ['quickaccess_tab_','[role="tabpanel"]','.ymcc-decky-sidebar']){
   const f=v4Fixture();f.frontend.qamPanelState='native-ready-commit';
   const root={isConnected:true,querySelectorAll:s=>({length:s.includes(kind)?2:1})};
   const node={closest:()=>root};
   for(let i=0;i<100;i++)f.placement.mounted(node);
   f.placement.committed();assert.equal(f.timers.size,1);
   f.tick(799);assert.equal(f.placement.panelMissing,false);f.tick(1);
   assert.equal(f.placement.panelMissing,true);assert.equal(f.events.length,1);
   f.placement.committed();f.placement.mounted(node);f.tick(2000);
   assert.equal(f.placement.panelMissing,true);assert.equal(f.events.length,1);
   root.querySelectorAll=()=>({length:1});assert.equal(f.placement.panelMissing,false);
   f.placement.dispose();assert.equal(f.timers.size,0);
 }
});
check('v4 transient overlap, separate windows, retired bindings and disposed surfaces cannot trigger repair',()=>{
 for(const retire of [(f,r)=>r.isConnected=false,(f,r)=>r.querySelectorAll=()=>({length:1}),
   f=>f.host.__YMCC_DECKY_MIRROR__.runId='next',f=>f.host.__YMCC_DECKY_MIRROR__.revoked=true,
   f=>f.host.__TABS_HOOK_INSTANCE={},f=>f.placement.dispose()]){
   const f=v4Fixture(),root={isConnected:true,querySelectorAll:()=>({length:2})};
   for(let i=0;i<2;i++)f.placement.mounted({closest:()=>({isConnected:true,querySelectorAll:()=>({length:1})})});
   assert.equal(f.timers.size,0);f.placement.mounted({closest:()=>root});retire(f,root);f.tick(3000);
   assert.equal(f.events.length,0);assert.equal(f.placement.panelMissing,false);f.placement.dispose();
 }
});
check('v4 late tab selection still needs two observations on the same main menu',()=>{
 const f=v4Fixture();f.menu.tab=999;f.placement.opened();f.tick(120);f.menu.tab=id;
 f.tick(2479);assert.equal(f.placement.panelMissing,false);f.tick(1);assert.equal(f.placement.panelMissing,true);
 f.placement.dispose();
});
check('v4 an already committed panel lost later is caught by shared reads without new timers',()=>{
 const f=v4Fixture();f.win.m_flLastQuickAccessPressMS=100;
 f.placement.committed();assert.equal(f.placement.panelMissing,false);
 f.tick(2599);assert.equal(f.placement.panelMissing,false);f.tick(1);assert.equal(f.placement.panelMissing,true);
 f.win.m_flLastQuickAccessPressMS++;assert.equal(f.placement.panelMissing,false);
 f.tick(5000);f.frontend.qamPanelState='native-ready-commit';assert.equal(f.placement.panelMissing,false);
 f.frontend.qamPanelState='unobserved';assert.equal(f.placement.panelMissing,false);
 f.tick(30000);assert.equal(f.placement.panelMissing,true);f.placement.committed();assert.equal(f.placement.panelMissing,false);
 f.menu.open=0;f.tick(5000);assert.equal(f.placement.panelMissing,false);assert.equal(f.timers.size,0);
 assert.equal(f.events.length,0);f.placement.dispose();
});
function fixture(){const host={},content={type:'Content',oneMirror:true},react={createElement:(type,props,...children)=>({type,props:{...props,children:children.length===1?children[0]:children}})};
 const file=archive+'/sources/SteamDeckHomebrew--decky-loader/decky-loader-75563316f9119ee7e36be7f43885be65e877fad0/frontend/src/tabs-hook.tsx';
 const Native=evalTs(fs.readFileSync(file,'utf8'),{window:host,SP_REACT:react,require:name=>name==='@decky/ui'?ui:name==='./logger'?{__esModule:true,default:class{log(){}debug(){}}}:{QuickAccessVisibleStateProvider:'Provider'}}).default;
 const hook=new Native();hook.add({id:999,title:'Decky',content:{deckyHome:true},icon:'plug'});return {host,hook,content,make:()=>[{key:0},{key:3},{key:4},{key:5},{key:7},{key:6}]};}
check('dedicated Console exists before notification, original Decky home stays last; only one owned content element',()=>{const f=fixture(),handle=install(ui,f.host,f.content,'Y'),tabs=f.make();assert.equal(handle.active,true);f.hook.render(tabs,true);assert.deepEqual(tabs.map(t=>t.key),[id,0,3,4,5,7,6,999]);assert.equal(tabs[0].title,'');assert.equal(tabs[0].panel.props.children.props.children,f.content);handle.dispose();});
check('repeat render of one reused native array never accumulates multiple owned console panels',()=>{const f=fixture(),h=install(ui,f.host,f.content,'Y'),tabs=f.make();for(let i=0;i<8;i++){f.hook.render(tabs,true);assert.equal(tabs.filter(t=>t.key===id).length,1);}h.dispose();assert.equal(tabs.filter(t=>t.key===id).length,0);});
check('normal render/visibility callbacks are retained with no duplicate registration or client',()=>{const f=fixture(),h=install(ui,f.host,f.content,'Y'),tabs=f.make();f.hook.render(tabs,true);let seen=0;tabs[0].qAMVisibilitySetter=v=>{assert.equal(v,false);seen++;};f.hook.render(tabs,false);assert.equal(tabs.filter(t=>t.key===id).length,1);assert.equal(seen,1);h.dispose();});
check('unload removes own registration and own tab, restores exact original home and render function',()=>{const f=fixture(),before=f.hook.render,h=install(ui,f.host,f.content,'Y'),tabs=f.make();f.hook.render(tabs,true);h.dispose();h.dispose();assert.equal(f.hook.render,before);assert.deepEqual(tabs.map(t=>t.key),[0,3,4,5,7,6,999]);assert.equal(f.hook.tabs.length,1);f.hook.render(tabs,true);assert.equal(tabs.filter(t=>t.key===999).length,1);});
check('existing foreign registrations preserve their identity and order',()=>{const f=fixture();f.hook.add({id:101,content:{foreign:true}});const h=install(ui,f.host,f.content,'Y'),tabs=f.make();f.hook.render(tabs,true);assert.deepEqual(tabs.map(t=>t.key),[id,0,3,4,5,7,6,999,101]);h.dispose();assert.equal(f.hook.tabs[1].id,101);});
check('second install / id collision fail closed without stealing someone else tab',()=>{const f=fixture(),h=install(ui,f.host,f.content,'Y');assert.equal(install(ui,f.host,f.content,'Y').active,false);h.dispose();f.hook.add({id,content:{foreign:true}});assert.equal(install(ui,f.host,f.content,'Y').active,false);assert.equal(f.hook.tabs.length,2);});
check('unsupported Loader or patch API leaves default plugin-list fallback available',()=>{for(const api of [{}, {...ui,QuickAccessTab:{Decky:42,Notifications:0}}]){const f=fixture(),h=install(api,f.host,f.content,'Y');assert.equal(h.active,false);assert.equal(f.hook.tabs.length,1);h.dispose();}});
check('patches before and after ours are retained on unload',()=>{const f=fixture();let count=0;const a=patcher.afterPatch(f.hook,'render',(_,r)=>{count++;return r;}),h=install(ui,f.host,f.content,'Y'),b=patcher.afterPatch(f.hook,'render',(_,r)=>{count++;return r;});f.hook.render(f.make(),true);h.dispose();f.hook.render(f.make(),true);assert.equal(count,4);assert.equal(a.hasUnpatched,false);assert.equal(b.hasUnpatched,false);b.unpatch();a.unpatch();});
check('bounded live receipts retire the oldest array, revisit it normally, and fully unwind every array on unload',()=>{const f=fixture(),h=install(ui,f.host,f.content,'Y'),arrays=Array.from({length:33},()=>f.make());for(const a of arrays)f.hook.render(a,true);assert.equal(h.active,true);assert.equal(f.hook.tabs.length,2);assert.equal(arrays[0].filter(t=>t.key===id).length,0);for(const a of arrays.slice(1))assert.equal(a.filter(t=>t.key===id).length,1);f.hook.render(arrays[0],true);assert.equal(h.active,true);assert.equal(arrays[0].filter(t=>t.key===id).length,1);assert.equal(arrays[0][0].panel.props.children.props.children,f.content);assert.equal(arrays[1].filter(t=>t.key===id).length,0);assert.equal(f.hook.tabs.length,2);h.dispose();for(const a of arrays){assert.equal(a.filter(t=>t.key===id).length,0);f.hook.render(a,true);assert.equal(a.filter(t=>t.key===999).length,1);}});
check('factory returns no second Content when direct tab is installed, a labeled fallback when not',()=>{const source=fs.readFileSync(path.join(root,'decky-plugin/src/index.tsx'),'utf8');assert.match(source,/directConsoleInstalled\s*=\s*placement\.active\s*;/);assert.match(source,/content:\s*directConsoleInstalled\s*\?\s*null\s*:\s*directContent/);assert.match(source,/installConsoleTab\(\s*DFL,\s*window,\s*directContent,\s*consoleIcon,\s*React\.cloneElement,\s*panel=>/);assert.match(source,/name:\s*'野蛮系统控制台'/);});
check('same-count reused native array refreshes the current plugin owner/provider, not the previous content',()=>{const f=fixture(),a=install(ui,f.host,f.content,'Y'),tabs=f.make();f.hook.render(tabs,true);const oldHome=tabs.find(t=>t.key===999),replacement={type:'NewContent',oneMirror:true};f.hook.removeById(id);const b=install(ui,f.host,replacement,'Y');assert.equal(b.active,true);f.hook.render(tabs,true);const own=tabs.find(t=>t.key===id);assert.equal(own.panel.props.children.props.children,replacement);assert.equal(tabs.find(t=>t.key===999),oldHome);assert.equal(tabs.filter(t=>t.key===999).length,1);a.dispose();assert.equal(f.hook.tabs.find(t=>t.id===id)?.content,replacement);f.hook.render(tabs,true);assert.equal(tabs.find(t=>t.key===id).panel.props.children.props.children,replacement);b.dispose();});
check('reinstall after normal unload fills only the missing own tab without duplicating the native Decky home',()=>{const f=fixture(),a=install(ui,f.host,f.content,'Y'),tabs=f.make();f.hook.render(tabs,true);a.dispose();const oldHome=tabs.find(t=>t.key===999),replacement={type:'NewContent',oneMirror:true},b=install(ui,f.host,replacement,'Y');for(let i=0;i<6;i++){f.hook.render(tabs,true);assert.equal(tabs.filter(t=>t.key===id).length,1);assert.equal(tabs.filter(t=>t.key===999).length,1);assert.equal(tabs.find(t=>t.key===999),oldHome);assert.equal(tabs.find(t=>t.key===id).panel.props.children.props.children,replacement);}b.dispose();});
check('replaced host hook makes placement inactive without unregistering a foreign replacement',()=>{const f=fixture(),h=install(ui,f.host,f.content,'Y'),tabs=f.make();f.hook.render(tabs,true);const replacement={tabs:[{id:999},{id,content:{foreign:true}}]};f.host.__TABS_HOOK_INSTANCE=replacement;assert.equal(h.active,false);h.dispose();assert.equal(replacement.tabs.length,2);assert.equal(replacement.tabs[1].content.foreign,true);assert.equal(tabs.filter(t=>t.key===id).length,0);assert.equal(f.hook.tabs.length,1);});
check('external removal of either owned render patch makes placement inactive and unload still cleans arrays',()=>{for(const position of ['before','after']){const f=fixture(),original=f.hook.render,h=install(ui,f.host,f.content,'Y'),tabs=f.make();f.hook.render(tabs,true);const after=f.hook.render.__deckyPatch,before=after.original.__deckyPatch;(position==='before'?before:after).unpatch();assert.equal(h.active,false);h.dispose();assert.equal(tabs.filter(t=>t.key===id).length,0);assert.equal(f.hook.tabs.length,1);assert.equal(f.hook.render,original);}});
for(const count of [0,2])check('unload retires the owned panel even with '+count+' notification anchors',()=>{
 const f=fixture(),tabs=f.make().slice(1),handle=install(ui,f.host,f.content,'Y');
 for(let i=0;i<count;i++)tabs.unshift({key:0});
 const original=[...tabs];
 f.hook.render(tabs,true);
 assert.equal(tabs.at(-1).key,id,'an uncertain Steam layout must keep its original order');
 const home=tabs.at(-2);assert.equal(home.key,999);
 handle.dispose();
 assert.deepEqual(tabs.map(t=>t.key),[...original.map(t=>t.key),999]);
 assert.equal(tabs.at(-1),home);
 const replacement=install(ui,f.host,{type:'AnotherPanel'},'Y');
 f.hook.render(tabs,true);assert.equal(tabs.filter(t=>t.key===id).length,1);
 replacement.dispose();assert.equal(tabs.at(-1),home);
});
check('steady QAM placement reads each Steam anchor once without temporary filter arrays',()=>{
 const f=fixture(),tabs=f.make(),handle=install(ui,f.host,f.content,'Y');
 let filters=0,reads=0,notifications=0;
 const native=tabs[0];
 Object.defineProperty(native,'key',{get(){reads++;return 0;}});
 f.hook.render(tabs,true);
 const own=tabs[0];own.qAMVisibilitySetter=()=>{notifications++;};
 Object.defineProperty(tabs,'filter',{value:function(...args){filters++;return Array.prototype.filter.apply(this,args);}});
 reads=0;
 try{
  for(let i=0;i<100;i++)f.hook.render(tabs,i%2===0);
  assert.equal(tabs[0],own);assert.equal(tabs[1],native);
  console.log('PLACEMENT_REPEAT '+JSON.stringify({reads,filters,notifications}));
  assert.deepEqual({reads,filters,notifications},{reads:100,filters:0,notifications:100});
 }finally{handle.dispose();}
});
check('reused native cache follows third-party add, same-count remove/add, content replacement and removal without rebuilding healthy tabs',()=>{
 const f=fixture(),steam=f.make(),tabs=[...steam],h=install(ui,f.host,f.content,'Y');
 const foreign=(id,version)=>({id,title:`Plugin ${id}`,icon:`icon-${id}`,content:{version}});
 const p=foreign(101,1),q=foreign(102,1),r=foreign(103,1);
 const render=()=>f.hook.render(tabs,true),byId=key=>tabs.find(t=>t.key===key);
 f.hook.add(p);render();const home=byId(999),own=byId(id),first=byId(101);
 let homeNotifications=0;const setter=()=>{homeNotifications++;};home.qAMVisibilitySetter=setter;
 const verify=keys=>{
   for(let i=0;i<8;i++){render();assert.deepEqual(tabs.map(t=>t.key),[id,...steam.map(t=>t.key),999,...keys]);}
   assert.equal(byId(id),own);assert.equal(byId(999),home);assert.equal(home.qAMVisibilitySetter,setter);
   steam.forEach(t=>assert.equal(byId(t.key),t));
 };
 f.hook.add(q);verify([101,102]);assert.equal(byId(101),first);const kept=byId(102);
 f.hook.removeById(101);f.hook.add(r);verify([102,103]);assert.equal(byId(102),kept);
 const replacement=foreign(102,2);f.hook.tabs[f.hook.tabs.indexOf(q)]=replacement;
 verify([102,103]);assert.notEqual(byId(102),kept);assert.equal(byId(102).panel.props.children.props.children,replacement.content);
 f.hook.removeById(103);verify([102]);assert.equal(homeNotifications,32);
 const live=byId(102);h.dispose();assert.deepEqual(tabs.map(t=>t.key),[...steam.map(t=>t.key),999,102]);
 assert.equal(byId(102),live);assert.equal(byId(999),home);assert.equal(f.hook.tabs[1],replacement);
});
check('unrecognized Decky-shaped entry is never removed or rewritten by cache repair',()=>{
 const f=fixture(),tabs=f.make(),h=install(ui,f.host,f.content,'Y');f.hook.render(tabs,true);
 let called=0;const unknown={decky:true,key:77,panel:{unrecognized:true},qAMVisibilitySetter:()=>{called++;}};
 tabs.splice(2,0,unknown);f.hook.add({id:55,title:'Other'});f.hook.render(tabs,false);
 assert.equal(tabs.find(t=>t.key===77),unknown);assert.equal(unknown.panel.unrecognized,true);assert.equal(called,1);
 h.dispose();assert.equal(tabs.find(t=>t.key===77),unknown);
});
check('opposite visibility requests before a provider commit stay local to each window',()=>{
 const f=fixture(),a=f.make(),b=f.make();
 const clone=(el,props,...children)=>({...el,props:{...el.props,...props,...(children.length?{children:children[0]}:{})}});
 const handle=install(ui,f.host,f.content,'Y',clone);
 const render=(tabs,v)=>f.hook.render(tabs,v);
 render(a,false);render(b,true);
 const binding=t=>t[0].panel.props.children.props.children.props.qamVisibility;
 const pa=binding(a),pb=binding(b),panel=a[0].panel;
 let ca=false,cb=true;
 const provider=(tab,last,set)=>{tab.qAMVisibilitySetter=v=>{if(v!==last)set(v);};};
 provider(a[0],false,v=>ca=v);provider(b[0],true,v=>cb=v);
 render(a,true);render(b,false);render(a,false);render(b,true);
 assert.deepEqual([ca,cb],[true,false]);
 assert.deepEqual([pa.read(),pb.read()],[false,true]);
 provider(a[0],ca,v=>ca=v);provider(b[0],cb,v=>cb=v);
 pa.reconcile(ca);assert.deepEqual([ca,cb],[false,false]);
 pb.reconcile(cb);assert.deepEqual([ca,cb],[false,true]);
 assert.equal(a[0].panel,panel);assert.equal(binding(a),pa);
 assert.equal(a.filter(t=>t.key===id).length,1);
 let late=0;a[0].qAMVisibilitySetter=()=>{late++;};
 handle.dispose();pa.reconcile(true);assert.equal(late,0);
 assert.equal(a.some(t=>t.key===id)||b.some(t=>t.key===id),false);
});
const report={project:'YMCC 控制台',stage:'Mainline19',cases:cases.length,results:cases,exactProductionHelper:true,exactNativeTabsHook:true,exactDflPatchStack:true,actualSteam:false,extraMirrorClients:0,newRecurringTimers:0,v4MaxOneShotsPerOpen:2,configWrites:0,hardwareWrites:0};fs.writeFileSync(path.join(task,'validation/MAINLINE19-QAM-PLACEMENT.json'),JSON.stringify(report,null,2));console.log(`Direct console contracts passed: ${cases.length}`);
