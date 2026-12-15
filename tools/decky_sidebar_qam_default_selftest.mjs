// Actual Valve menu class + pinned Decky Navigation/patcher + production default-tab helper.
// Memory-only windows. This test cannot create/open a real Steam window or operate hardware.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {execFileSync} from 'node:child_process';import {createRequire} from 'node:module';import crypto from 'node:crypto';
import {root,validation} from './fixtures/decky_task_paths.mjs';
const require=createRequire(path.join(root,'package.json')),{transformSync}=require('esbuild');
const archive='G:/YeManCC-Work/Archives/Steam-QAM-YMCC-Wishlist-20261009';
const source=fs.readFileSync(process.argv[2]||path.join(validation,'valve-menu-class.js'),'utf8');
const tar=entry=>execFileSync('tar',['-xOf',archive+'/downloads/decky--ui--4.12.1.tgz',entry],{encoding:'utf8'});
const patcherSource=tar('package/src/utils/patcher.ts'),navigationSource=tar('package/src/modules/Router.ts');
const evaluate=(text,globals={})=>{const module={exports:{}};vm.runInNewContext(transformSync(text,{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,console:{debug(){},warn(){},error(){},info(){}},...globals});return module.exports;};
const patcher=evaluate(patcherSource),helper=evaluate(fs.readFileSync(path.join(root,'decky-plugin/src/qamDefaultTab.ts'),'utf8'));
const id=100019,cases=[];const check=(name,fn)=>{fn();cases.push(name);};
function fixture({around=true,refuseNavigation=false}={}){
 const events=[],selections=[],connectionChecks=[];
 const enums={None:0,Main:1,QuickAccess:2},tabs={Settings:4,Friends:3,Decky:999,Notifications:0};
 const Menu=vm.runInNewContext(source+';h;',{i:enums,n:tabs,a:{Gn(){},fm:fn=>fn},m:{Pf:class{Init(){}}},p:{oy:{GamepadUIAudio:{PlayNavSound:sound=>events.push(sound)}}},c:{PN:{OpenSideMenu:'open',CloseSideMenu:'close'}},d:{y:{ReportTrackedAction:()=>{}}},g:{LN:{SetQAMFriendsChatExpanded(){}}},console:{info(){}}});
 const windowStore={SteamUIWindows:[],OverlayWindows:[]};let focused=null;
 const host={SteamUIStore:{GetFocusedWindowInstance:()=>focused},Event:class{constructor(type){this.type=type;}},dispatchEvent(event){assert.equal(this,host);connectionChecks.push({event,menu:(focused??main).MenuStore.GetOpenSideMenu()});return true;}};let owner=true;
 const Router={WindowStore:windowStore};
 const navigation=evaluate(navigationSource,{window:host,require:name=>{if(name==='../logger')return {default:class{warn(){}error(){}},__esModule:true};if(name==='../webpack')return {findModuleExport:()=>Router};throw Error('Unexpected navigation import '+name);}});
 const dfl={...patcher,...navigation,Router,replacePatch:around?patcher.replacePatch:undefined};
 if(refuseNavigation)dfl.replacePatch=(target,...args)=>{
  if(target===dfl.Navigation)throw Error('no Navigation replacePatch');
  return patcher.replacePatch(target,...args);
 };
 function addWindow({vr=false,gamepad=true,primary=false}={}){
  const w={IsAnyVRWindow:()=>vr,IsGamepadUIWindow:()=>gamepad};w.MenuStore=new Menu(w);
  // Emulate Steam's actual immutable own MobX bound action; leave it intact throughout.
  const original=w.MenuStore.OpenQuickAccessMenu;
  Object.defineProperty(w.MenuStore,'OpenQuickAccessMenu',{value:function(...args){selections.push(args);return original.apply(w.MenuStore,args);},writable:false,configurable:false});
  windowStore.SteamUIWindows.push(w);if(primary)windowStore.GamepadUIMainWindowInstance=w;return w;
 }
 const main=addWindow({primary:true});focused=main;
 const h=helper.installConsoleDefault(dfl,host,id,()=>owner);
 return {h,dfl,host,main,menu:main.MenuStore,events,selections,connectionChecks,addWindow,focus:w=>{focused=w;},revoke:()=>{owner=false;},Menu};
}
check('installation performs no selection or opening and preserves the immutable bound action',()=>{const f=fixture();assert.equal(f.h.active,true);assert.equal(f.menu.GetOpenSideMenu(),0);assert.equal(f.menu.GetQuickAccessTab(),4);assert.equal(f.selections.length,0);assert.equal(Object.getOwnPropertyDescriptor(f.menu,'OpenQuickAccessMenu').writable,false);f.h.dispose();});
check('three-dot toggle selects console before the single original menu opening',()=>{const f=fixture();f.menu.ToggleSideMenu(2);assert.equal(f.menu.GetQuickAccessTab(),id);assert.equal(f.menu.GetOpenSideMenu(),2);assert.deepEqual(f.events,['open']);assert.deepEqual(f.selections,[[id,false]]);f.h.dispose();});
check('the next three-dot press closes without reopening or changing the user tab',()=>{const f=fixture();f.menu.ToggleSideMenu(2);f.menu.OpenQuickAccessMenu(5,false);const n=f.selections.length;f.menu.ToggleSideMenu(2);assert.equal(f.menu.GetOpenSideMenu(),0);assert.equal(f.menu.GetQuickAccessTab(),5);assert.equal(f.selections.length,n);assert.deepEqual(f.events,['open','close']);f.h.dispose();});
check('every fresh open defaults back to console after navigating another tab',()=>{const f=fixture();for(let n=0;n<100;n++){f.menu.ToggleSideMenu(2);assert.equal(f.menu.GetQuickAccessTab(),id);f.menu.OpenQuickAccessMenu(4,false);f.menu.ToggleSideMenu(2);}assert.equal(f.events.length,200);assert.equal(f.menu.GetOpenSideMenu(),0);f.h.dispose();});
check('native main-menu toggle retains its original selected tab and sound count',()=>{const f=fixture();f.menu.ToggleSideMenu(1);assert.equal(f.menu.GetQuickAccessTab(),4);assert.equal(f.menu.GetOpenSideMenu(),1);assert.equal(f.selections.length,0);f.h.dispose();});
check('explicit false toggle neither opens nor selects',()=>{const f=fixture();f.menu.ToggleSideMenu(2,false);assert.equal(f.menu.GetOpenSideMenu(),0);assert.equal(f.selections.length,0);f.h.dispose();});
check('explicit true toggle opens once and repeated true does not steal active navigation',()=>{const f=fixture();f.menu.ToggleSideMenu(2,true);f.menu.OpenQuickAccessMenu(3,false);const n=f.selections.length;f.menu.ToggleSideMenu(2,true);assert.equal(f.menu.GetQuickAccessTab(),3);assert.equal(f.selections.length,n);assert.deepEqual(f.events,['open']);f.h.dispose();});
check('generic Decky Navigation OpenSideMenu selects console once before opening',()=>{const f=fixture();f.dfl.Navigation.OpenSideMenu(2);assert.equal(f.menu.GetQuickAccessTab(),id);assert.equal(f.menu.GetOpenSideMenu(),2);assert.deepEqual(f.selections,[[id,false]]);f.h.dispose();});
check('Navigation chooses the tab on the same window that receives the opening during focus handoff',()=>{
 const f=fixture(),overlay=f.addWindow();let reads=0;
 f.host.SteamUIStore.GetFocusedWindowInstance=()=>++reads===1?overlay:f.main;
 f.focus(overlay);
 try{
  f.dfl.Navigation.OpenSideMenu(2);
  assert.deepEqual([reads,overlay.MenuStore.GetOpenSideMenu(),overlay.MenuStore.GetQuickAccessTab(),f.menu.GetOpenSideMenu(),f.menu.GetQuickAccessTab()],[1,2,id,0,4]);
  assert.deepEqual(f.selections,[[id,false]]);assert.deepEqual(f.events,['open']);
  assert.equal(f.connectionChecks.length,1);assert.equal(f.connectionChecks[0].menu,2);
 }finally{f.h.dispose();}
});
check('explicit Navigation destinations require only the Decky focus lookup',()=>{
 const f=fixture();let reads=0;
 f.host.SteamUIStore.GetFocusedWindowInstance=()=>{reads++;return f.main;};
 try{
  f.dfl.Navigation.OpenSideMenu(1);
  f.dfl.Navigation.OpenQuickAccessMenu(5);
  assert.equal(reads,2);assert.deepEqual(f.selections,[[5]]);assert.equal(f.menu.GetQuickAccessTab(),5);
  assert.equal(f.connectionChecks.length,1);
 }finally{f.h.dispose();}
});
check('a failed route cannot select the next independent direct opening',()=>{
 const f=fixture(),patch=f.dfl.Navigation.OpenSideMenu.__deckyPatch,original=patch.original;
 const failure=Error('navigation failed');patch.original=()=>{throw failure;};
 try{
  assert.throws(()=>f.dfl.Navigation.OpenSideMenu(2),error=>error===failure);
  assert.equal(f.selections.length,0);assert.equal(f.connectionChecks.length,0);
  f.menu.OpenSideMenu(2);
  assert.equal(f.menu.GetQuickAccessTab(),4);assert.equal(f.connectionChecks.length,1);
 }finally{patch.original=original;f.h.dispose();}
});
check('nested generic openings keep separate ownership and direct openings stay native',()=>{
 const f=fixture(),other=f.addWindow();let nested=false;
 f.host.SteamUIStore.GetFocusedWindowInstance=()=>{
  if(nested)return other;
  nested=true;f.dfl.Navigation.OpenSideMenu(2);return f.main;
 };
 try{
  f.dfl.Navigation.OpenSideMenu(2);
  assert.equal(f.menu.GetQuickAccessTab(),id);assert.equal(other.MenuStore.GetQuickAccessTab(),id);
  assert.equal(f.connectionChecks.length,2);assert.deepEqual(f.events,['open','open']);
  f.menu.CloseSideMenus();f.menu.OpenQuickAccessMenu(5);
  assert.equal(f.menu.GetQuickAccessTab(),5);
 }finally{f.h.dispose();}
});
check('an explicit native tab opened while focus resolves cannot consume the outer request',()=>{
 const f=fixture(),other=f.addWindow();let nested=false;
 f.host.SteamUIStore.GetFocusedWindowInstance=()=>{
  if(nested)return other;
  nested=true;f.dfl.Navigation.OpenQuickAccessMenu(5);return f.main;
 };
 try{
  f.dfl.Navigation.OpenSideMenu(2);
  assert.deepEqual([other.MenuStore.GetQuickAccessTab(),f.menu.GetQuickAccessTab()],[5,id]);
  assert.deepEqual(f.selections,[[5],[id,false]]);
  assert.equal(f.connectionChecks.length,2);assert.deepEqual(f.events,['open','open']);
 }finally{f.h.dispose();}
});
for(const action of ['performance','main','side'])check('direct '+action+' while resolving focus cannot consume a Decky opening',()=>{
 const f=fixture(),other=f.addWindow();let reads=0;
 const resolve=()=>{
  ++reads;
  if(action==='performance')other.MenuStore.OpenQuickAccessMenu(5);
  else other.MenuStore.OpenSideMenu(action==='main'?1:2);
  return f.main;
 };
 f.host.SteamUIStore.GetFocusedWindowInstance=resolve;
 try{
  f.dfl.Navigation.OpenSideMenu(2);
  assert.deepEqual([other.MenuStore.GetQuickAccessTab(),f.menu.GetQuickAccessTab()],[action==='performance'?5:4,id]);
  assert.equal(reads,1);assert.equal(f.host.SteamUIStore.GetFocusedWindowInstance,resolve);
  assert.equal(other.MenuStore.GetOpenSideMenu(),action==='main'?1:2);assert.equal(f.menu.GetOpenSideMenu(),2);
  assert.deepEqual(f.events,['open','open']);
  assert.equal(f.connectionChecks.length,action==='main'?1:2);
 }finally{f.h.dispose();}
});
for(const inherited of [false,true])check('successive Decky navigation reads focus once and restores the '+(inherited?'inherited':'own')+' resolver',()=>{
 const f=fixture(),overlay=f.addWindow();let reads=0,selected=f.main;
 const resolve=function(){++reads;assert.equal(this,f.host.SteamUIStore);return selected;};
 const source={GetFocusedWindowInstance:resolve};
 const store=f.host.SteamUIStore=inherited?Object.create(source):source;
 try{
  for(let i=0;i<100;i++){
   selected=i%2?f.main:overlay;f.focus(selected);
   f.dfl.Navigation.OpenSideMenu(2);
   assert.equal(selected.MenuStore.GetQuickAccessTab(),id);
   assert.equal(selected.MenuStore.GetOpenSideMenu(),2);
   assert.equal(f.connectionChecks.length,i+1);
   assert.equal(store.GetFocusedWindowInstance,resolve);
   assert.equal(Object.hasOwn(store,'GetFocusedWindowInstance'),!inherited);
   selected.MenuStore.CloseSideMenus();selected.MenuStore.OpenQuickAccessMenu(4,false);
  }
  assert.equal(reads,100);assert.equal(f.events.length,200);
 }finally{f.h.dispose();}
});
check('an internal focus lookup cannot reserve the navigation for its own direct native call',()=>{
 const f=fixture(),other=f.addWindow(),store=f.host.SteamUIStore;
 let reads=0;
 const resolve=function(){
  if(++reads===2)return other;
  this.GetFocusedWindowInstance().MenuStore.OpenQuickAccessMenu(5);
  return f.main;
 };
 store.GetFocusedWindowInstance=resolve;
 try{
  f.dfl.Navigation.OpenSideMenu(2);
  assert.deepEqual([reads,other.MenuStore.GetQuickAccessTab(),f.menu.GetQuickAccessTab()],[2,5,id]);
  assert.equal(store.GetFocusedWindowInstance,resolve);
  assert.deepEqual(f.events,['open','open']);assert.equal(f.connectionChecks.length,2);
 }finally{f.h.dispose();}
});
check('a throwing focus resolver preserves Decky fallback and never leaves an observation',()=>{
 const f=fixture(),other=f.addWindow();let calls=0;
 const resolve=()=>{++calls;other.MenuStore.OpenQuickAccessMenu(5);throw Error('focus unavailable');};
 f.host.SteamUIStore.GetFocusedWindowInstance=resolve;
 try{
  f.dfl.Navigation.OpenSideMenu(2);
  assert.equal(f.host.SteamUIStore.GetFocusedWindowInstance,resolve);
  assert.deepEqual([calls,other.MenuStore.GetQuickAccessTab(),f.menu.GetQuickAccessTab()],[1,5,id]);
  assert.deepEqual(f.events,['open','open']);assert.equal(f.connectionChecks.length,2);
 }finally{f.h.dispose();}
});
check('an immutable resolver never selects the old window when focus changes',()=>{
 const f=fixture(),other=f.addWindow();let calls=0;
 const resolve=()=>++calls===1?other:f.main;
 Object.defineProperty(f.host.SteamUIStore,'GetFocusedWindowInstance',{value:resolve,writable:false,configurable:false});
 try{
  f.dfl.Navigation.OpenSideMenu(2);
  assert.equal(f.host.SteamUIStore.GetFocusedWindowInstance,resolve);
  assert.equal(other.MenuStore.GetQuickAccessTab(),other.MenuStore.GetOpenSideMenu()===2?id:4);
  assert.deepEqual(f.events,['open']);assert.equal(f.connectionChecks.length,1);
  f.menu.CloseSideMenus();f.dfl.Navigation.OpenSideMenu(2);
  assert.equal(f.menu.GetQuickAccessTab(),id);
 }finally{f.h.dispose();}
});
check('a foreign Decky resolver patch added during focus survives return and unload',()=>{
 const f=fixture(),store=f.host.SteamUIStore;
 let foreign,seen=0;
 const resolve=()=>{
  if(!foreign)foreign=patcher.afterPatch(store,'GetFocusedWindowInstance',(_args,receiver)=>{seen++;return receiver;});
  return f.main;
 };
 store.GetFocusedWindowInstance=resolve;
 try{
  f.dfl.Navigation.OpenSideMenu(2);
  assert.equal(f.menu.GetQuickAccessTab(),id);assert.equal(foreign.original,resolve);
  f.h.dispose();assert.equal(store.GetFocusedWindowInstance(),f.main);assert.equal(seen,1);
 }finally{f.h.dispose();foreign?.unpatch();}
 assert.equal(store.GetFocusedWindowInstance,resolve);
});
check('unload during focus resolution leaves the in-flight Steam navigation intact',()=>{
 const f=fixture();
 f.host.SteamUIStore.GetFocusedWindowInstance=()=>{f.h.dispose();return f.main;};
 f.dfl.Navigation.OpenSideMenu(2);
 assert.equal(f.menu.GetOpenSideMenu(),2);assert.equal(f.menu.GetQuickAccessTab(),4);
 assert.equal(f.connectionChecks.length,0);assert.equal(f.selections.length,0);
});
for(const options of [{around:false},{refuseNavigation:true}])check('partial patch APIs retain the navigation fallback '+JSON.stringify(options),()=>{
 const f=fixture(options);
 try{
  assert.equal(f.h.active,true);f.dfl.Navigation.OpenSideMenu(2);
  assert.equal(f.menu.GetQuickAccessTab(),id);assert.equal(f.menu.GetOpenSideMenu(),2);
  assert.deepEqual(f.events,['open']);assert.equal(f.connectionChecks.length,options.around===false?0:1);
 }finally{f.h.dispose();}
});
check('Decky Navigation opening the default Decky entry goes directly to console',()=>{const f=fixture();f.dfl.Navigation.OpenQuickAccessMenu(999);assert.equal(f.menu.GetQuickAccessTab(),id);assert.equal(f.menu.GetOpenSideMenu(),2);assert.deepEqual(f.selections,[[id]]);f.h.dispose();});
check('Decky Navigation with no requested tab defaults to console',()=>{const f=fixture();f.dfl.Navigation.OpenQuickAccessMenu();assert.equal(f.menu.GetQuickAccessTab(),id);assert.equal(f.menu.GetOpenSideMenu(),2);f.h.dispose();});
check('explicit native Navigation target such as notifications or performance is retained',()=>{for(const key of [0,3,4,5,6,7,90001]){const f=fixture();f.dfl.Navigation.OpenQuickAccessMenu(key);assert.equal(f.menu.GetQuickAccessTab(),key);assert.equal(f.menu.GetOpenSideMenu(),2);f.h.dispose();}});
check('manual native tab selection, including original Decky home, remains available',()=>{const f=fixture();f.menu.ToggleSideMenu(2);for(const key of [0,4,5,999,id]){f.menu.OpenQuickAccessMenu(key,false);assert.equal(f.menu.GetQuickAccessTab(),key);assert.equal(f.menu.GetOpenSideMenu(),2);}f.h.dispose();});
check('already visible generic opening preserves a user selected tab',()=>{const f=fixture();f.menu.ToggleSideMenu(2);f.menu.OpenQuickAccessMenu(0,false);f.dfl.Navigation.OpenSideMenu(2);assert.equal(f.menu.GetQuickAccessTab(),0);assert.deepEqual(f.events,['open']);f.h.dispose();});
check('suppressed menu requests do not change its selection or open it',()=>{const f=fixture();f.menu.m_cSuppressRequests=1;f.menu.ToggleSideMenu(2);f.dfl.Navigation.OpenSideMenu(2);assert.equal(f.menu.GetOpenSideMenu(),0);assert.equal(f.menu.GetQuickAccessTab(),4);assert.equal(f.selections.length,0);f.h.dispose();});
check('future gamepad overlay using the verified class follows the same default',()=>{const f=fixture();const overlay=f.addWindow();f.focus(overlay);overlay.MenuStore.ToggleSideMenu(2);assert.equal(overlay.MenuStore.GetQuickAccessTab(),id);assert.equal(f.menu.GetOpenSideMenu(),0);overlay.MenuStore.CloseSideMenus();f.dfl.Navigation.OpenQuickAccessMenu(999);assert.equal(overlay.MenuStore.GetQuickAccessTab(),id);f.h.dispose();});
check('VR and non-gamepad windows retain original navigation',()=>{for(const flags of [{vr:true},{gamepad:false}]){const f=fixture();const w=f.addWindow(flags);f.focus(w);w.MenuStore.ToggleSideMenu(2);assert.equal(w.MenuStore.GetQuickAccessTab(),4);f.dfl.Navigation.OpenQuickAccessMenu(999);assert.equal(w.MenuStore.GetQuickAccessTab(),999);f.h.dispose();}});
check('missing focused window uses the same original Navigation fallback',()=>{const f=fixture();f.focus(null);f.dfl.Navigation.OpenSideMenu(2);assert.equal(f.menu.GetQuickAccessTab(),id);f.h.dispose();});
check('revoked console registration disables automatic selection immediately',()=>{const f=fixture();f.revoke();f.menu.ToggleSideMenu(2);assert.equal(f.menu.GetQuickAccessTab(),4);f.dfl.Navigation.OpenQuickAccessMenu(999);assert.equal(f.menu.GetQuickAccessTab(),999);f.h.dispose();});
check('unload restores the verified prototype and Navigation wrapper without touching state',()=>{const f=fixture();const original=f.dfl.Navigation.OpenSideMenu.__deckyPatch.original,protoOriginal=f.Menu.prototype.ToggleSideMenu.__deckyPatch.original;f.h.dispose();f.h.dispose();assert.equal(f.Menu.prototype.ToggleSideMenu,protoOriginal);assert.equal(f.dfl.Navigation.OpenSideMenu,original);f.menu.ToggleSideMenu(2);assert.equal(f.menu.GetQuickAccessTab(),4);});
check('patches added after ours remain active when our plugin is unloaded',()=>{const f=fixture();let called=0;const other=patcher.beforePatch(f.Menu.prototype,'ToggleSideMenu',()=>called++);f.h.dispose();f.menu.ToggleSideMenu(2);assert.equal(called,1);assert.equal(f.menu.GetQuickAccessTab(),4);assert.equal(other.hasUnpatched,false);other.unpatch();});
check('unrecognized enum or Steam class safely retains existing behavior',()=>{const f=fixture();f.h.dispose();for(const dfl of [{...f.dfl,SideMenu:{None:0,QuickAccess:10}},{...f.dfl,Router:{WindowStore:{}}},{...f.dfl,beforePatch:undefined}]){assert.equal(helper.installConsoleDefault(dfl,f.host,id,()=>true).active,false);}assert.equal(f.menu.GetQuickAccessTab(),4);});
check('installation sends no connection check; every real QAM toggle opening checks after Steam opens',()=>{const f=fixture();assert.equal(f.connectionChecks.length,0);for(let i=0;i<3;i++){f.menu.ToggleSideMenu(2);assert.equal(f.connectionChecks.length,i+1);const {event,menu}=f.connectionChecks[i];assert.equal(menu,2);assert.equal(event.type,'ymcc-decky-connection-check');assert.deepEqual(Object.keys(event),['type']);assert.equal('detail' in event,false);f.menu.ToggleSideMenu(2);assert.equal(f.connectionChecks.length,i+1);}assert.equal(f.events.length,6);f.h.dispose();});
check('Navigation and direct MenuStore opening paths each send one check without changing selection',()=>{const f=fixture();const paths=[()=>f.dfl.Navigation.OpenSideMenu(2),()=>f.dfl.Navigation.OpenQuickAccessMenu(999),()=>f.menu.OpenSideMenu(2),()=>f.menu.OpenQuickAccessMenu(5)];for(let i=0;i<paths.length;i++){f.menu.CloseSideMenus();f.menu.OpenQuickAccessMenu(4,false);paths[i]();assert.equal(f.connectionChecks.length,i+1);assert.equal(f.connectionChecks[i].menu,2);assert.equal(f.menu.GetQuickAccessTab(),[id,id,4,5][i]);}f.h.dispose();});
check('revoked console ownership still checks a real opening without selecting the console',()=>{const f=fixture();f.revoke();assert.equal(f.h.active,false);f.menu.ToggleSideMenu(2);assert.equal(f.menu.GetQuickAccessTab(),4);assert.equal(f.connectionChecks.length,1);f.menu.CloseSideMenus();f.dfl.Navigation.OpenQuickAccessMenu(999);assert.equal(f.menu.GetQuickAccessTab(),999);assert.equal(f.connectionChecks.length,2);f.h.dispose();});
check('closing, non-QAM actions and repeated already-open requests send no connection check',()=>{const f=fixture();f.menu.ToggleSideMenu(2,false);f.menu.OpenSideMenu(1);f.menu.OpenSideMenu(0);assert.equal(f.connectionChecks.length,0);f.menu.ToggleSideMenu(2,true);assert.equal(f.connectionChecks.length,1);f.menu.ToggleSideMenu(2,true);f.menu.OpenSideMenu(2);f.dfl.Navigation.OpenSideMenu(2);f.menu.OpenQuickAccessMenu(999,false);assert.equal(f.connectionChecks.length,1);f.menu.ToggleSideMenu(2,false);assert.equal(f.connectionChecks.length,1);f.h.dispose();});
check('suppressed, VR and non-gamepad openings do not send checks',()=>{for(const flags of [{},{vr:true},{gamepad:false}]){const f=fixture(),w=Object.keys(flags).length?f.addWindow(flags):f.main;f.focus(w);if(!Object.keys(flags).length)w.MenuStore.m_cSuppressRequests=1;w.MenuStore.ToggleSideMenu(2);f.dfl.Navigation.OpenSideMenu(2);w.MenuStore.OpenSideMenu(2);f.dfl.Navigation.OpenQuickAccessMenu(999);assert.equal(f.connectionChecks.length,0);f.h.dispose();}});
check('nested calls to the same opening are coalesced without changing the native sound or return',()=>{const f=fixture();let nested=false;const other=patcher.beforePatch(f.Menu.prototype,'OpenSideMenu',function(args){if(args[0]===2&&!nested){nested=true;this.OpenSideMenu(2);nested=false;}});assert.equal(f.menu.OpenSideMenu(2),undefined);assert.equal(f.connectionChecks.length,1);assert.deepEqual(f.events,['open']);other.unpatch();f.h.dispose();});
check('reentry after the native open state changes does not erase the opening receipt',()=>{
 const f=fixture();let state=0;
 Object.defineProperty(f.menu,'m_eOpenSideMenu',{get:()=>state,set(value){state=value;if(value===2)f.menu.OpenSideMenu(2);}});
 try{assert.equal(f.menu.OpenSideMenu(2),undefined);assert.equal(f.menu.GetOpenSideMenu(),2);assert.deepEqual(f.events,['open']);assert.equal(f.connectionChecks.length,1);}
 finally{f.h.dispose();}
});
check('verified future gamepad windows and missing-focus fallback both check actual openings',()=>{const f=fixture(),overlay=f.addWindow();f.focus(overlay);overlay.MenuStore.ToggleSideMenu(2);assert.equal(f.connectionChecks.length,1);assert.equal(f.connectionChecks[0].menu,2);f.focus(null);f.dfl.Navigation.OpenSideMenu(2);assert.equal(f.connectionChecks.length,2);assert.equal(f.connectionChecks[1].menu,2);f.h.dispose();});
check('missing replacePatch preserves original selection behavior and sends no check',()=>{const f=fixture({around:false});assert.equal(f.h.active,true);f.menu.ToggleSideMenu(2);assert.equal(f.menu.GetQuickAccessTab(),id);assert.equal(f.menu.GetOpenSideMenu(),2);assert.equal(f.connectionChecks.length,0);f.menu.ToggleSideMenu(2);assert.deepEqual(f.events,['open','close']);f.h.dispose();});
check('a throwing native action releases the observation without emitting a check',()=>{
 const f=fixture(),error=Error('native action failed');let state=0,fail=true;
 Object.defineProperty(f.menu,'m_eOpenSideMenu',{get:()=>state,set(value){if(fail)throw error;state=value;}});
 try{assert.throws(()=>f.menu.OpenSideMenu(2),e=>e===error);assert.equal(f.connectionChecks.length,0);fail=false;f.menu.OpenSideMenu(2);assert.equal(f.connectionChecks.length,1);}
 finally{f.h.dispose();}
});
check('event receiver errors do not change the original menu action or its return value',()=>{const f=fixture();f.host.dispatchEvent=()=>{throw Error('observation receiver failed');};assert.equal(f.menu.OpenSideMenu(2),undefined);assert.equal(f.menu.GetOpenSideMenu(),2);assert.equal(f.menu.GetQuickAccessTab(),4);assert.deepEqual(f.events,['open']);f.h.dispose();});
check('unload restores OpenSideMenu and stops checks while a foreign patch remains intact',()=>{const f=fixture(),original=f.Menu.prototype.OpenSideMenu.__deckyPatch.original;let calls=0;const other=patcher.afterPatch(f.Menu.prototype,'OpenSideMenu',(_,result)=>{calls++;return result;});f.menu.ToggleSideMenu(2);assert.equal(f.connectionChecks.length,1);f.menu.CloseSideMenus();f.h.dispose();f.h.dispose();f.menu.ToggleSideMenu(2);assert.equal(f.connectionChecks.length,1);assert.equal(calls,2);assert.equal(other.hasUnpatched,false);other.unpatch();assert.equal(f.Menu.prototype.OpenSideMenu,original);});
const result={status:'passed',checks:cases.length,cases,actualValveMenuClassSha256:crypto.createHash('sha256').update(source).digest('hex'),exactDeckyNavigation:true,exactDeckyPatcher:true,actualSteamOperated:false,timersCreated:0};fs.writeFileSync(path.join(validation,'QAM-DEFAULT-REGRESSION.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
