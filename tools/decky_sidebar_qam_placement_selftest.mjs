// Exact production helper + pinned native TabsHook + pinned DFL patch stack, inert React only.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {execFileSync} from 'node:child_process';import {createRequire} from 'node:module';import {root,task} from './fixtures/decky_task_paths.mjs';
const require=createRequire(path.join(root,'package.json')),{transformSync}=require('esbuild');
const evalTs=(source,extra={})=>{const module={exports:{}};vm.runInNewContext(transformSync(source,{loader:'tsx',format:'cjs',jsxFactory:'SP_REACT.createElement'}).code,{module,exports:module.exports,WeakMap,WeakSet,WeakRef,console:{debug(){}},...extra});return module.exports;};
const archive='G:/YeManCC-Work/Archives/Steam-QAM-YMCC-Wishlist-20261009';
const patcher=evalTs(execFileSync('tar',['-xOf',archive+'/downloads/decky--ui--4.12.1.tgz','package/src/utils/patcher.ts'],{encoding:'utf8'}));
const defaults=evalTs(fs.readFileSync(path.join(root,'decky-plugin/src/qamDefaultTab.ts'),'utf8'));
const {installConsoleTab:install,YMCC_CONSOLE_TAB_ID:id}=evalTs(fs.readFileSync(path.join(root,'decky-plugin/src/qamPlacement.ts'),'utf8'),{require:name=>{assert.equal(name,'./qamDefaultTab');return defaults;}});
const ui={...patcher,QuickAccessTab:{Decky:999,Notifications:0},ErrorBoundary:'Boundary'},cases=[];const check=(name,fn)=>{fn();cases.push(name);};
check('v4 registers once via public QAM state and preserves replacement on unload',()=>{
 let tabs=[{id:999}];
 const hook={qamState:{publicState:()=>({tabs})},add(t){tabs.push(t)},removeById(k){tabs=tabs.filter(t=>t.id!==k)}};
 const host={__TABS_HOOK_INSTANCE:hook},first=install(ui,host,{},'Y');
 assert.equal(first.active,true);assert.deepEqual(tabs.map(t=>t.id),[999,id]);
 assert.equal(install(ui,host,{},'Y').active,false);
 tabs=[{id:999}];const next=install(ui,host,{},'Y');first.dispose();
 assert.equal(next.active,true);next.dispose();next.dispose();assert.deepEqual(tabs.map(t=>t.id),[999]);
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
check('factory returns no second Content when direct tab is installed, a labeled fallback when not',()=>{const source=fs.readFileSync(path.join(root,'decky-plugin/src/index.tsx'),'utf8');assert.match(source,/directConsoleInstalled\s*=\s*placement\.active\s*;/);assert.match(source,/content:\s*directConsoleInstalled\s*\?\s*null\s*:\s*directContent/);assert.match(source,/installConsoleTab\(\s*DFL,\s*window,\s*directContent,\s*consoleIcon,\s*React\.cloneElement\s*\)/);assert.match(source,/name:\s*'野蛮系统控制台'/);});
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
const report={project:'YMCC 控制台',stage:'Mainline19',cases:cases.length,results:cases,exactProductionHelper:true,exactNativeTabsHook:true,exactDflPatchStack:true,actualSteam:false,extraMirrorClients:0,newRuntimeTimers:0,configWrites:0,hardwareWrites:0};fs.writeFileSync(path.join(task,'validation/MAINLINE19-QAM-PLACEMENT.json'),JSON.stringify(report,null,2));console.log(`Direct console contracts passed: ${cases.length}`);
