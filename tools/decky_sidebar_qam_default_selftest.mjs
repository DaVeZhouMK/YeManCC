// Actual Valve menu class + pinned Decky Navigation/patcher + production default-tab helper.
// Memory-only windows. This test cannot create/open a real Steam window or operate hardware.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {execFileSync} from 'node:child_process';import {createRequire} from 'node:module';import crypto from 'node:crypto';
import {root,validation,writeValidation,readDeckyInput} from './fixtures/decky_task_paths.mjs';
const require=createRequire(path.join(root,'package.json')),{transformSync}=require('esbuild');
const archive='G:/YeManCC-Work/Archives/Steam-QAM-YMCC-Wishlist-20261009';
// --steam-sp <steamui/sp.js> replays the installed class without running the Steam bundle.
const hash=text=>crypto.createHash('sha256').update(text).digest('hex');
let installedClassHash,installedButton,buttonDelay=300;
const installed=process.argv[2]==='--steam-sp';
const menuFile=installed?process.argv[3]:(process.argv[2]||path.join(validation,'valve-menu-class.js'));
const bundle=readDeckyInput(menuFile,32*1024**2).toString('utf8');
function readMenuSource(){
 if(!installed)return bundle;
 // The December client moved the same actions into an anonymous chunk class.
 // Pin both complete bodies before evaluating them with inert local imports.
 const modern='PF=class{m_cSuppressRequests=0;m_eOpenSideMenu=0;';
 if(bundle.includes(modern)){
  const start=bundle.indexOf(modern),action='OnQuickAccessButtonPressed(){',offset=bundle.indexOf(action);
  assert(start===bundle.lastIndexOf(modern)&&offset>=0&&offset===bundle.lastIndexOf(action));
  const body=bundle.slice(start,start+2667);
  installedButton=bundle.slice(offset,offset+384);
  installedClassHash=hash(body);
  assert.equal(installedClassHash,'17146781d229da1a7344f57848198114f2b1f10160dc954a4f7be0b97a6be912');
  assert.equal(hash(installedButton),'deebed5dff6afde1a449513fb8622a7cfee5e70f799df69d1ebfbcdb1b36bcb3');
  assert.equal(bundle.split('n8i=230,').length,2);
  buttonDelay=230;
  return 'const h=((he,ot,SF,$,sc,jF,t_,NF)=>{let PF;'+body+';return PF})(a.Gn,a.fm,m.Pf,p.oy,c.PN,g.LN,d.y,n)';
 }
 const marker='class w{m_cSuppressRequests=0;m_eOpenSideMenu=0;',start=bundle.indexOf(marker);
 assert(start>=0&&start===bundle.lastIndexOf(marker),'Expected one supported Steam MenuStore class');
 const body=bundle.slice(start,start+2721);
 installedClassHash=hash(body);
 const buttonStart=bundle.indexOf('OnQuickAccessButtonPressed(){');
 assert(buttonStart>=0&&buttonStart===bundle.lastIndexOf('OnQuickAccessButtonPressed(){'));
 installedButton=bundle.slice(buttonStart,buttonStart+390);
 assert.equal(hash(installedButton),'21201a51df5d50e680536fa36c46639470c6f0d2054b5756d420a283a7aec3ce','Steam QAM action changed');
 assert(bundle.slice(0,bundle.lastIndexOf('class ',buttonStart)).endsWith('const O=300;let v=1;'),'Steam QAM timing changed');
 assert.equal(installedClassHash,'a22d63de366f1364360aa85263381ab65ee170622d6bf253f44a612501916813','Steam MenuStore changed. Review its actions and fixture mappings before replay.');
 // Adapt the minified module locals to the fixture equivalents, preserving the entire class.
 return 'const h=((e,s,c,o,u,i,m)=>{'+body+';return w})(a,m,p,c,g,d,n)';
}
const source=readMenuSource();
const input=readDeckyInput(archive+'/downloads/decky--ui--4.12.1.tgz',1024**2);
assert.equal(hash(input),'1ba1c43d93cdf83add882afe0dd62c7b017468197e006564ab65c0bf3e3778de');
function tar(entry,expected){
 const bytes=execFileSync('tar',['-xOf','-',entry],{input,windowsHide:true,maxBuffer:8192,timeout:10000});
 assert.equal(hash(bytes),expected);
 return bytes.toString('utf8');
}
const patcherSource=tar('package/src/utils/patcher.ts','517be9bbbb517598c665444a7027eeae0f6badf70fac8b1b1514ab3fcfb0c7a1');
const navigationSource=tar('package/src/modules/Router.ts','f6fb861b1a6991ac08f0eb1ce63d4ee86f799179244052d2ebb8444c4589dc55');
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
for(const tab of [undefined,999])for(const gamepad of [true,false])check('default QAM '+tab+' follows one actual receiver gamepad='+gamepad,()=>{
 const f=fixture(),first=f.addWindow({gamepad});let reads=0;
 const resolve=()=>++reads===1?first:f.main;
 f.host.SteamUIStore.GetFocusedWindowInstance=resolve;
 try{
  if(tab===undefined)f.dfl.Navigation.OpenQuickAccessMenu();else f.dfl.Navigation.OpenQuickAccessMenu(tab);
  assert.deepEqual([reads,first.MenuStore.GetOpenSideMenu(),first.MenuStore.GetQuickAccessTab(),f.menu.GetOpenSideMenu(),f.menu.GetQuickAccessTab()],[1,2,gamepad?id:tab,0,4]);
  assert.equal(f.host.SteamUIStore.GetFocusedWindowInstance,resolve);
  assert.equal(f.connectionChecks.length,gamepad?1:0);assert.deepEqual(f.events,['open']);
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
for(const route of ['side','decky','default'])for(const inherited of [false,true])check('successive '+route+' navigation reads focus once and restores the '+(inherited?'inherited':'own')+' resolver',()=>{
 const f=fixture(),overlay=f.addWindow();let reads=0,selected=f.main;
 const resolve=function(){++reads;assert.equal(this,f.host.SteamUIStore);return selected;};
 const source={GetFocusedWindowInstance:resolve};
 const store=f.host.SteamUIStore=inherited?Object.create(source):source;
 try{
  for(let i=0;i<100;i++){
   selected=i%2?f.main:overlay;f.focus(selected);
   if(route==='decky')f.dfl.Navigation.OpenQuickAccessMenu(999);
   else if(route==='default')f.dfl.Navigation.OpenQuickAccessMenu();
   else f.dfl.Navigation.OpenSideMenu(2);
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
check('Decky Navigation opening the default Decky entry goes directly to console',()=>{const f=fixture();f.dfl.Navigation.OpenQuickAccessMenu(999);assert.equal(f.menu.GetQuickAccessTab(),id);assert.equal(f.menu.GetOpenSideMenu(),2);assert.deepEqual(f.selections,[[999],[id,false]]);assert.deepEqual(f.events,['open']);assert.equal(f.connectionChecks.length,1);f.h.dispose();});
check('reselecting Decky on an open menu changes only the tab',()=>{
 const f=fixture();
 try{
  f.menu.OpenQuickAccessMenu(4);
  f.dfl.Navigation.OpenQuickAccessMenu(999);
  assert.equal(f.menu.GetQuickAccessTab(),id);
  assert.deepEqual(f.events,['open']);assert.equal(f.connectionChecks.length,1);
 }finally{f.h.dispose();}
});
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
check('installation sends no connection check; every real QAM toggle opening checks after Steam opens',()=>{const f=fixture();assert.equal(f.connectionChecks.length,0);for(let i=0;i<3;i++){f.menu.ToggleSideMenu(2);assert.equal(f.connectionChecks.length,i+1);const {event,menu}=f.connectionChecks[i];assert.equal(menu,2);assert.equal(event.type,'ymcc-decky-connection-check');assert.deepEqual(Object.keys(event),['type','ymccMainMenu']);assert.equal(event.ymccMainMenu,true);assert.equal('detail' in event,false);f.menu.ToggleSideMenu(2);assert.equal(f.connectionChecks.length,i+1);}assert.equal(f.events.length,6);f.h.dispose();});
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
if(installedButton)check('installed Steam QAM button follows its game overlay, including fast repeat and suppressed requests',()=>{
 const f=fixture(),overlay=f.addWindow();
 let now=1000,enabled=false,keyboard=false;
 const button=vm.runInNewContext('({'+installedButton+'}).OnQuickAccessButtonPressed',{
  l:{oy:{BHomeAndQuickAccessButtonsEnabled:()=>enabled,WindowStore:{BHasStandaloneKeyboard:()=>keyboard}}},
  $:{BHomeAndQuickAccessButtonsEnabled:()=>enabled,WindowStore:{BHasStandaloneKeyboard:()=>keyboard}},
  performance:{now:()=>now},O:300,u:{Ez:{QuickAccess:2}},n8i:buttonDelay,MF:{QuickAccess:2}
 });
 const receiver={m_MenuStore:overlay.MenuStore,m_flLastQuickAccessPressMS:0,m_VirtualKeyboardManager:{IsShowingVirtualKeyboard:{Value:false}}};
 const press=()=>button.call(receiver);
 try{
  press();enabled=true;keyboard=true;press();keyboard=false;
  assert.deepEqual(f.selections,[]);assert.equal(receiver.m_flLastQuickAccessPressMS,0);
  press();assert.equal(overlay.MenuStore.GetQuickAccessTab(),id);assert.equal(overlay.MenuStore.GetOpenSideMenu(),2);
  now+=buttonDelay-1;press();assert.equal(overlay.MenuStore.GetOpenSideMenu(),2);
  now+=1;press();assert.equal(overlay.MenuStore.GetOpenSideMenu(),0);
  overlay.MenuStore.m_cSuppressRequests=1;now+=300;press();assert.equal(overlay.MenuStore.GetOpenSideMenu(),0);
  overlay.MenuStore.m_cSuppressRequests=0;now+=300;press();assert.equal(overlay.MenuStore.GetOpenSideMenu(),2);
  assert.deepEqual(f.events,['open','close','open']);assert.equal(f.connectionChecks.length,2);
  assert.equal(f.menu.GetOpenSideMenu(),0);assert.equal(f.menu.GetQuickAccessTab(),4);
 }finally{f.h.dispose();}
});
const dispatchMenuSource=fs.readFileSync(path.join(root,'native/steam_live.js'),'utf8');
for(const kind of ['reopen','already-open','navigation','blur','standalone','suppress','locked','vr','pagehide','expired','overrun','revoked','replaced','next-run','new-button','new-tab','new-window','new-store','new-home','short-edge','old-close']){
 const f=fixture(),w=f.main,s=f.host.SteamUIStore,m=f.menu;
 let mono=1000,wall=5000,presses=0,waits=0,hide=null;
 try{
  const clock={now:()=>mono};
  const host=f.host;
  s.WindowStore=f.dfl.Router.WindowStore;s.ActiveWindowInstance=w;
  s.BHomeAndQuickAccessButtonsEnabled=()=>true;
  s.WindowStore.BHasStandaloneKeyboard=()=>false;
  s.GetShowingLockScreen=()=>false;
  host.__YMCC_DECKY_MIRROR__={runId:'same'};
  host.__YMCC_DECKY_FRONTEND__={active:true};
  host.addEventListener=(type,fn)=>{if(type==='pagehide')hide=fn;};
  host.removeEventListener=(type,fn)=>{if(hide===fn)hide=null;};
  Object.assign(w,{WindowType:0,BHasMenus:()=>true,IsOverlayWindow:()=>false,m_flLastQuickAccessPressMS:0,
   m_flLastHomePressMS:0,m_locationPathname:'/library/home',
   OnQuickAccessButtonPressed(){++presses;if(mono-w.m_flLastQuickAccessPressMS>=230){w.m_flLastQuickAccessPressMS=mono;m.ToggleSideMenu(2);}}});
  const timer=(fn,ms)=>{
    if(ms>=1000)return 0;
    ++waits;mono+=ms;wall+=ms;
    if(kind==='already-open')m.ToggleSideMenu(2);
    if(kind==='navigation')w.m_locationPathname='/library/app/1';
    if(kind==='blur')s.ActiveWindowInstance=null;
    if(kind==='standalone')s.WindowStore.BHasStandaloneKeyboard=()=>true;
    if(kind==='suppress')m.m_cSuppressRequests=1;
    if(kind==='locked')s.GetShowingLockScreen=()=>true;
    if(kind==='vr')w.IsAnyVRWindow=()=>true;
    if(kind==='pagehide')hide?.();
    if(kind==='expired')wall+=5000;
    if(kind==='overrun')mono+=330;
    if(kind==='revoked')host.__YMCC_DECKY_MIRROR__.revoked=true;
    if(kind==='replaced')host.__YMCC_DECKY_MIRROR__={runId:'same'};
    if(kind==='next-run')host.__YMCC_DECKY_MIRROR__.runId='next';
    if(kind==='new-button')w.OnQuickAccessButtonPressed=()=>{throw Error('unexpected')};
    if(kind==='new-tab')m.OpenQuickAccessMenu(5,false);
    if(kind==='new-window')s.WindowStore.GamepadUIMainWindowInstance=f.addWindow();
    if(kind==='new-store')w.MenuStore=f.addWindow().MenuStore;
    if(kind==='new-home')w.m_flLastHomePressMS=mono;
    fn();return 1;
  };
  const live=vm.runInNewContext(dispatchMenuSource,{window:host,Date:{now:()=>wall},performance:clock,SteamClient:{},setTimeout:timer,clearTimeout(){}});
  const send=budget=>live({operation:'menu.button',menu:'quick-access',qamRoute:'steam-main',qamEdge:{issuedAt:wall,deadline:wall+budget}});
  m.ToggleSideMenu(2);
  const first=await send(2200);
  assert.equal(first.menu,0,kind);assert.equal(presses,1);
  const dt=kind==='old-close'?300:15;mono+=dt;wall+=dt;
  const second=await send(kind==='short-edge'?100:2200);
  const expectOpen=kind==='reopen'||kind==='old-close';
  assert.equal(waits,kind==='short-edge'||kind==='old-close'?0:1,kind);
  assert.equal(presses,expectOpen||kind==='short-edge'?2:1,kind);
  assert.equal(m.GetOpenSideMenu(),expectOpen||kind==='already-open'?2:0,kind);
  assert.equal(!!second.runtimeAccepted,expectOpen,kind);
  assert.equal(hide,null);assert.equal(host.__YMCC_MAIN_QAM_CLOSED__,undefined);
  cases.push('held main reopen '+kind);
 }finally{f.h.dispose();}
}
for(const kind of ['gate','keyboard','suppressed','inactive','late-user-open','late-user-close','store-replaced','window-replaced','unknown-gate','manual-ok']){
 const f=fixture(),w=f.main,s=f.host.SteamUIStore,m=f.menu;
 try{
  const during=kind==='late-user-open'||kind==='late-user-close';
  if(kind==='late-user-close')m.ToggleSideMenu(2);
  const read=m.GetOpenSideMenu.bind(m);
  let count=0,reads=0;
  s.WindowStore=f.dfl.Router.WindowStore;
  s.ActiveWindowInstance=kind==='inactive'?f.addWindow():w;
  s.GetShowingLockScreen=()=>false;
  s.BHomeAndQuickAccessButtonsEnabled=()=>{if(kind==='unknown-gate')throw Error('unavailable');return kind!=='gate';};
  s.WindowStore.BHasStandaloneKeyboard=()=>kind==='keyboard';
  if(kind==='suppressed')m.m_cSuppressRequests=1;
  if(during)m.GetOpenSideMenu=()=>{if(++reads===2)m.m_eOpenSideMenu=kind==='late-user-open'?2:0;return read();};
  Object.assign(w,{WindowType:0,BHasMenus:()=>true,IsOverlayWindow:()=>false,m_flLastQuickAccessPressMS:0,
   OnQuickAccessButtonPressed(){
    ++count;
    if(kind==='window-replaced')s.WindowStore.GamepadUIMainWindowInstance=f.addWindow();
    else if(kind==='store-replaced')w.MenuStore=f.addWindow().MenuStore;
    else if(kind==='manual-ok'||kind==='suppressed'){w.m_flLastQuickAccessPressMS=500;m.ToggleSideMenu(2);}
   }});
  const live=vm.runInNewContext(dispatchMenuSource,{window:f.host,performance:{now:()=>500},SteamClient:{},setTimeout,clearTimeout});
  const result=await live({operation:'menu.button',menu:'quick-access',qamRoute:'steam-main'});
  assert.equal(count,during?0:1,kind);
  assert.equal(result.menuTarget.buttonDispatch,during?'not-invoked':'returned');
  if(!during)assert.equal(result.menuTarget.qamOutcome,kind==='manual-ok'?'opened':'delivered-unconfirmed');
  if(kind==='manual-ok')assert.equal(result.menuTarget.panelCommit,'unobserved');
  if(during){
   assert.equal(result.ok,false);assert.equal(result.reason,'steam-qam-main-unavailable');
   assert.equal(read(),kind==='late-user-open'?2:0);
  }else if(kind.endsWith('replaced')){
   assert.equal(result.keyDelivered,true);assert.equal(result.runtimeAccepted,false);
   assert.equal(result.menu,null);assert.equal(result.menuTarget.menuReadback,'store-changed-after-key');
  }else if(kind==='manual-ok'){
   assert.equal(result.runtimeAccepted,true);assert.equal(result.menu,2);assert.equal(result.menuTarget.nativeKeyNoToggle,undefined);
  }else{
   assert.equal(result.keyDelivered,true);assert.equal(result.runtimeAccepted,false);assert.equal(read(),0);
   const fact=result.menuTarget.nativeKeyNoToggle;
   assert.equal(fact.stamp,kind==='suppressed'?'advanced':'unchanged');
   assert.equal(fact.buttonsEnabled,kind==='unknown-gate'?null:kind!=='gate');
   assert.equal(fact.standaloneKeyboard,kind==='keyboard');assert.equal(fact.menuSuppressed,kind==='suppressed');
   assert.equal(fact.mainActive,kind!=='inactive');
  }
  cases.push('single current main press '+kind);
 }finally{f.h.dispose();}
}
for(const kind of ['late','closed','reopened','expired','switched','changed-store','locked','vr','already-loaded','new-run','suppressed','declined','no-bootstrap','sleep','clock-rollback','wrong-tab','stale-stamp','late-overlay']){
 const f=fixture();f.h.dispose();
 const s=f.host.SteamUIStore,w=f.main,m=f.menu;
 let tick=500,presses=0;
 const clock={now:()=>tick};
 f.host.performance=clock;f.host.Date=Date;
 s.WindowStore=f.dfl.Router.WindowStore;s.GetShowingLockScreen=()=>false;
 if(kind!=='no-bootstrap')f.host.__YMCC_DECKY_MIRROR__={runId:'run-a'};
 if(kind==='already-loaded')f.host.__YMCC_DECKY_FRONTEND__={active:true};
 Object.assign(w,{WindowType:0,BHasMenus:()=>true,IsOverlayWindow:()=>false,m_flLastQuickAccessPressMS:0,
   OnQuickAccessButtonPressed(){presses++;if(kind!=='declined'){w.m_flLastQuickAccessPressMS=tick;m.ToggleSideMenu(2);}}});
 const live=vm.runInNewContext(dispatchMenuSource,{window:f.host,performance:clock,SteamClient:{},setTimeout,clearTimeout});
 const reply=await live({operation:'menu.button',menu:'quick-access',qamRoute:'steam-main'});
 assert.equal(reply.runtimeAccepted,kind!=='declined',JSON.stringify(reply));
 tick+=kind==='expired'?3000:250;
 if(kind==='sleep')f.host.Date={now:()=>Date.now()+50000};
 if(kind==='clock-rollback')f.host.Date={now:()=>Date.now()-50000};
 if(kind==='late-overlay')s.ActiveWindowInstance=f.addWindow();
 if(kind==='wrong-tab')m.OpenQuickAccessMenu(999,false);
 if(kind==='stale-stamp')w.m_flLastQuickAccessPressMS=tick;
 if(kind==='closed'||kind==='reopened')m.CloseSideMenus();
 if(kind==='reopened')w.OnQuickAccessButtonPressed();
 if(kind==='switched')m.OpenQuickAccessMenu(5,false);
 if(kind==='changed-store')s.WindowStore.GamepadUIMainWindowInstance=f.addWindow();
 if(kind==='locked')s.GetShowingLockScreen=()=>true;
 if(kind==='vr')w.IsAnyVRWindow=()=>true;
 if(kind==='new-run')f.host.__YMCC_DECKY_MIRROR__={runId:'run-b'};
 if(kind==='suppressed')m.m_cSuppressRequests=1;
 const beforeEvents=f.events.slice(),beforePresses=presses;
 const installed=helper.installConsoleDefault(f.dfl,f.host,id,()=>true);
 try{
  assert.equal(m.GetQuickAccessTab(),kind==='late'?id:kind==='switched'?5:kind==='wrong-tab'?999:4,kind);
  assert.deepEqual(f.events,beforeEvents);assert.equal(presses,beforePresses);
  assert.equal(f.connectionChecks.length,0);
  assert.equal(m.GetOpenSideMenu(),['closed','declined'].includes(kind)?0:2);
  cases.push('confirmed main QAM before plugin registration: '+kind);
 }finally{installed.dispose();}
}
// Exercise the actual strict button request without menu.inspect. Publication
// after refusal must not deliver the old key or block the next physical press.
for(const kind of ['no-store','no-main','no-menus','no-handler']){
 const f=fixture();f.h.dispose();
 const s=f.host.SteamUIStore,w=f.main,m=f.menu,stores=f.dfl.Router.WindowStore;
 let presses=0;
 const press=()=>{presses++;w.m_flLastQuickAccessPressMS=1000;m.ToggleSideMenu(2);};
 Object.assign(s,{ActiveWindowInstance:w,WindowStore:stores,GetShowingLockScreen:()=>false});
 Object.assign(w,{WindowType:0,BHasMenus:()=>kind!=='no-menus',IsOverlayWindow:()=>false,
   IsAnyVRWindow:()=>false,m_flLastQuickAccessPressMS:0,OnQuickAccessButtonPressed:kind==='no-handler'?undefined:press});
 if(kind==='no-store')s.WindowStore=undefined;
 if(kind==='no-main')stores.GamepadUIMainWindowInstance=null;
 const timers=new Set();
 const live=vm.runInNewContext(dispatchMenuSource,{window:f.host,performance:{now:()=>1000},SteamClient:{},
   setTimeout:cb=>{timers.add(cb);return cb;},clearTimeout:cb=>timers.delete(cb)});
 const button=()=>live({operation:'menu.button',menu:'quick-access',qamRoute:'steam-main'});
 const refused=await button();
 assert.equal(refused.ok,false,kind);
 assert.equal(refused.reason,kind==='no-handler'?'live-api-unavailable':'steam-qam-main-unavailable',kind);
 assert.equal(refused.mutated,false);assert.ok(!refused.keyDelivered);
 assert.equal(f.host.__ymccSteamLiveBusy,undefined);
 s.WindowStore=stores;stores.GamepadUIMainWindowInstance=w;
 w.BHasMenus=()=>true;w.OnQuickAccessButtonPressed=press;
 await Promise.resolve();
 assert.equal(presses,0);assert.equal(timers.size,0);assert.equal(m.GetOpenSideMenu(),0);
 const fresh=await button();
 assert.equal(fresh.runtimeAccepted,true,JSON.stringify(fresh));
 assert.equal(presses,1);assert.equal(m.GetOpenSideMenu(),2);assert.equal(timers.size,0);
 cases.push('startup refusal and fresh main QAM '+kind);
}
let handoffTimers=0;
for(const kind of ['ready','timeout','pagehide','stamp','menu','store','revoked','run','lock','suppress','resume','tab','hot','close','repeat','active-overlay','run-mutated','handler-changed','main-published','lost-active','wall-rollback','mono-rollback','late-event','edge-time','after-time','ready-then-pagehide','timeout-then-pagehide','timeout-then-overlay','unpublished','queued-expired','queued-boundary','queued-monotonic','queued-short','queued-before','queued-invalid']){
 const f=fixture();f.h.dispose();
 const s=f.host.SteamUIStore,w=f.main,m=f.menu;
 let tick=500,presses=0,wall=10000;
 s.ActiveWindowInstance=['main-published','unpublished'].includes(kind)?null:w;
 const clock={now:()=>tick},listeners=new Map(),timers=new Map();
 s.WindowStore=f.dfl.Router.WindowStore;s.GetShowingLockScreen=()=>false;
 Object.assign(f.host,{performance:clock,Date:{now:()=>wall},__YMCC_DECKY_MIRROR__:{runId:'run-a'},
   addEventListener:(k,cb)=>listeners.set(k,cb),removeEventListener:(k,cb)=>{if(listeners.get(k)===cb)listeners.delete(k);}});
 Object.assign(w,{WindowType:0,BHasMenus:()=>true,IsOverlayWindow:()=>false,m_flLastQuickAccessPressMS:0,
   OnQuickAccessButtonPressed(){presses++;w.m_flLastQuickAccessPressMS=tick;m.ToggleSideMenu(2);}});
 if(kind==='hot')f.host.__YMCC_DECKY_FRONTEND__={active:true};
 if(kind==='close')m.ToggleSideMenu(2);
 const live=vm.runInNewContext(dispatchMenuSource,{window:f.host,performance:clock,Date:f.host.Date,SteamClient:{},
   setTimeout:(cb,delay)=>{if(delay===450)handoffTimers++;timers.set(cb,delay);return cb;},clearTimeout:cb=>timers.delete(cb)});
 const request={operation:'menu.button',menu:'quick-access',qamRoute:'steam-main'};
 if(kind.startsWith('queued-'))request.qamEdge={issuedAt:kind==='queued-before'?9990:10000,
   deadline:({'queued-boundary':10500,'queued-short':10219,'queued-before':9999,'queued-invalid':13001})[kind]??10499};
 const task=live(request);
 const wait=!['hot','close','queued-short','queued-before','queued-invalid'].includes(kind);
 assert.equal(listeners.size,wait?2:0,kind);
 let plugin;
 if(wait){
  assert.equal(presses,0);assert.deepEqual([...timers.values()],[450]);
  const waitMs=kind.startsWith('queued-')?500:kind.startsWith('timeout')?450:220;
  tick+=waitMs;wall+=kind==='resume'?60000:waitMs;
  if(kind==='queued-monotonic')wall=10001;
  if(kind==='wall-rollback')wall=9999;
  if(kind==='mono-rollback')tick=499;
  if(kind==='late-event')tick=1151;
  if(kind==='edge-time'){tick=1150;wall=10650;}
  if(kind==='after-time')wall=10651;
  if(kind==='active-overlay')s.ActiveWindowInstance=f.addWindow();
  if(kind==='main-published')s.ActiveWindowInstance=w;
  if(kind==='unpublished')s.ActiveWindowInstance=undefined;
  if(kind==='lost-active')s.ActiveWindowInstance=null;
  if(kind==='run-mutated')f.host.__YMCC_DECKY_MIRROR__.runId='run-b';
  if(kind==='handler-changed')w.OnQuickAccessButtonPressed=()=>{presses++;};
  if(kind==='stamp')w.m_flLastQuickAccessPressMS=tick;
  if(kind==='menu')m.OpenSideMenu(2);
  if(kind==='tab')m.OpenQuickAccessMenu(5,false);
  if(kind==='store')s.WindowStore.GamepadUIMainWindowInstance=f.addWindow();
  if(kind==='revoked')f.host.__YMCC_DECKY_MIRROR__.revoked=true;
  if(kind==='run')f.host.__YMCC_DECKY_MIRROR__={runId:'run-b'};
  if(kind==='lock')s.GetShowingLockScreen=()=>true;
  if(kind==='suppress')m.m_cSuppressRequests=1;
  if(kind==='repeat')assert.equal((await live(request)).reason,'live-busy');
  if(kind.startsWith('timeout')){
   [...timers.keys()][0]();
   if(kind==='timeout-then-pagehide')listeners.get('pagehide')?.();
   if(kind==='timeout-then-overlay')s.ActiveWindowInstance=f.addWindow();
  }
  else if(kind==='pagehide')listeners.get('pagehide')();
  else {
   plugin=helper.installConsoleDefault(f.dfl,f.host,id,()=>true);
   f.host.__YMCC_DECKY_FRONTEND__={active:true};
   listeners.get('ymcc-decky-frontend-ready')();
   if(kind==='ready-then-pagehide')listeners.get('pagehide')?.();
  }
 }
 const result=await task;
 try{
  const accepted=['ready','timeout','hot','close','repeat','main-published','edge-time','unpublished','queued-boundary','queued-short'].includes(kind);
  assert.equal(presses,Number(accepted),kind);
  assert.equal(result.ok,accepted,kind);
  if(!accepted)assert.equal(result.reason,kind==='queued-invalid'?'steam-qam-main-edge-invalid':kind.startsWith('queued-')?'steam-qam-main-edge-expired':'steam-qam-main-unavailable',kind);
  if(kind==='ready'||kind==='repeat')assert.equal(m.GetQuickAccessTab(),id);
  if(kind==='close')assert.equal(m.GetOpenSideMenu(),0);
  assert.equal(listeners.size,0);assert.equal(timers.size,0);
  cases.push('bounded pre-registration handoff '+kind);
 }finally{plugin?.dispose();}
}
// Replay only hash-pinned Steam settings and reorder functions. Original
// native row and onClick must reach the popup owner; hardware is not used.
if(installedClassHash==='17146781d229da1a7344f57848198114f2b1f10160dc954a4f7be0b97a6be912'){
 const native=(name,size,sha)=>{
  const marker='function '+name+'(',i=bundle.indexOf(marker);
  assert(i>=0&&i===bundle.lastIndexOf(marker));
  const fn=bundle.slice(i,i+size);assert.equal(hash(fn),sha,'review Steam source before replaying '+name);
  return fn;
 };
 const functions=[
  native('NNi',1834,'b7b4554af4d50703159fd410bf8234538a0d332f7047f5f507a9222c52b65d41'),
  native('NBn',163,'db712ff20471b21df3bbea6e9101ad3b6964efe5c474c7cb3f9a5549fa3f6ea1'),
  native('PH',59,'858668c4f4b4d947da315c1b3bcf655f6e426a4d1d150d8ec531bcf190f743fd'),
  native('Lw',53,'bf8262906314ca7eb62bd5f4765b45dfe7a2b399222efbff6b3f75d710714775')
 ];
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),el=React.createElement;
 let running=true,slots=[],blocked=false,button,expected,ownerWindow,label;
 const opens=[],token='#QuickAccess_ReorderControllers_Button';
 const localize=name=>name===token?label:name;
 const ButtonItem=props=>{button=props;return el('button',null,props.children)};
 const jsx=(type,props)=>{const node=el(type,props);if(type===ButtonItem)expected=node.props;return node};
 const ports={Y:{jsx,jsxs:jsx,Fragment:React.Fragment},K:read=>read(),$: {get MainRunningApp(){return running?{}:null}},
  O5:{GetControllers:()=>slots.map(nXInputIndex=>({nXInputIndex}))},WF:()=>blocked,fi:()=>({ownerWindow}),
  Ct:()=>({}),Hfn:()=>[false],FF:()=>100020,NF:{Settings:4},MF:{QuickAccess:2},rln:on=>assert(!on),
  A:localize,rC:'section',iC:'div',es:ButtonItem,MBn:'native-order-dialog',Va:(modal,win)=>opens.push({modal,win}),
  ONi:'other',MNi:'other',PNi:'other',Amn:'other'};
 for(const key of ['de','Kfn','Wkr','Kkr','nR','cF','t5','oI','RF'])ports[key]=()=>false;
 const settings=vm.runInNewContext(functions.join('\n')+';NNi',ports);
 const {installConsoleTab}=evaluate(fs.readFileSync(path.join(root,'decky-plugin/src/qamPlacement.ts'),'utf8'),{require:key=>{assert.equal(key,'./qamDefaultTab');return helper}});
 const nativePanel=el(settings),padId=100020,registration=[{id:999}];
 const render=props=>props;
 function tree(){
  const tabs=[{key:0},{key:4,panel:nativePanel}];
  return [{type:render,props:{tabs,vr:false}},{type:render,props:{tabs,activeTab:padId,bMenuVisible:true}}];
 }
 const target={type:()=>({type:tree,props:{onFocusNavDeactivated(){}}})},patch=patcher.afterPatch(target,'type',(_,n)=>n);
 const hook={qamState:{publicState:()=>({tabs:registration})},qamBrowserViewPatch:patch,add:t=>registration.push(t),
  removeById:id=>registration.splice(registration.findIndex(t=>t.id===id),1)};
 const host={__TABS_HOOK_INSTANCE:hook,SP_REACT:React,LocalizationManager:{LocalizeString:localize}};
 const ui={...patcher,QuickAccessTab:{Settings:4,Decky:999},ButtonItem,
  findInReactTree:(nodes,find)=>[nodes].flat().find(find),createReactTreePatcher:([find],prepare)=>(args,node)=>{patcher.afterPatch(find(node),'type',prepare);return node}};
 const icon={},content=el('main'),controller={icon:{},content:el('div',{controller:true})};
 const p=installConsoleTab(ui,host,content,icon,null,panel=>panel,undefined,undefined,undefined,{controller});
 const page=(id,entry)=>({key:id,tab:entry.icon,decky:true,panel:el('boundary',null,el('provider',null,entry.content))});
 const pad=page(padId,controller),main=page(id,{icon,content});
 function project(visible=true,activeTab=padId,foreign=false){
  const n=target.type(),[,panels]=n.type(n.props);
  panels.props.tabs.push(main,foreign?{...pad,tab:{}}:pad);
  const result=panels.type({...panels.props,bMenuVisible:visible,activeTab});
  const ready=(result.props??result).tabs;
  assert.equal(pad.panel.props.children.props.children,controller.content,'original remains intact');
  return ready.find(t=>t.key===padId).panel.props.children.props.children.props.nativeOrder;
 }
 check('controller order row is scoped to the visible, owned controller tab only',()=>{
  assert.equal(project(false),undefined);assert.equal(project(true,4),undefined);
  assert.equal(project(true,id),undefined);assert.equal(project(true,padId,true),undefined);
 });
 for(const [game,pads,oobe,show] of [[false,[0,1],false,false],[true,[],false,false],[true,[0],false,false],
  [true,[1],false,true],[true,[19],false,true],[true,[20],false,false],[true,[-1],false,false],
  [true,[0,1],true,false],[true,[0,1],false,true]]){
  check('official reorder: game='+game+' slots='+pads+' blocked='+oobe,()=>{
   running=game;slots=pads;blocked=oobe;
   for(const surface of ['main','overlay']){
    label=surface==='main'?'对控制器重新排序':'Reorder Controllers';
    ownerWindow={surface};button=expected=undefined;
    const row=project();assert(row);
    const html=renderToStaticMarkup(row);
    assert.equal(!!button,show);assert.equal(!!html,show);
    if(!show)continue;
    assert.equal(button.onClick,expected.onClick);assert.equal(button.children,label);
    assert.equal(button.layout,'below');assert.equal(button.bottomSeparator,'none');
    button.onClick();assert.equal(opens.length,1);const opened=opens.pop();
    assert.equal(opened.modal.type,'native-order-dialog');assert.equal(opened.win,ownerWindow);
   }
  });
 }
 p.dispose();assert.equal(project(),undefined);patch.unpatch();
}
const result={status:'passed',checks:cases.length,cases,buttonSha256:installedButton&&hash(installedButton),actualValveMenuClassSha256:installedClassHash??hash(source),fixtureSha256:hash(source),exactDeckyNavigation:true,exactDeckyPatcher:true,actualSteamOperated:false,simulatedHandoffTimers:handoffTimers};writeValidation(path.join(validation,'QAM-DEFAULT-REGRESSION.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
