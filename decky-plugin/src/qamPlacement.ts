import { installConsoleDefault } from './qamDefaultTab';
// Dedicated, direct-to-controls console tab. Original Decky home is left intact.
export const YMCC_CONSOLE_TAB_ID = 100019;
export const YMCC_CONTROLLER_TAB_ID = 100020;
type ExtraPanels={
  controller?:{icon:any;content:any};
  soundtrack?:(panel:any)=>any;
};
// Decky 4 may attach first to the game overlay when Steam has already
// mounted both windows. A mounted React SimpleMemo retains its resolved type
// (and its alternate) even after Decky patched the shared elementType.
// Reuse only Decky's own installed renderer, never a YMCC replacement.
function reconcileDeckyMain(dfl:any,host:any):void {
  const loader=host.DeckyPluginLoader,hook=host.__TABS_HOOK_INSTANCE;
  const win=dfl.Router?.WindowStore?.GamepadUIMainWindowInstance;
  if(!hook||loader?.tabsHook!==hook||typeof hook.qamState?.publicState!=='function'||
     win?.IsOverlayWindow?.()!==false||win.IsAnyVRWindow?.()!==false||win.BHasMenus?.()!==true||
     typeof dfl.getReactInstance!=='function')return;
  const doc=win.BrowserWindow?.document;
  if(!doc||doc.defaultView!==win.BrowserWindow)return;
  const attach=(id:string,patch:any,router:boolean)=>{
    const element=doc.getElementById(id);
    if(!element?.isConnected||element.ownerDocument!==doc||patch?.property!=='type'||patch.hasUnpatched!==false||
       patch.object?.$$typeof!==Symbol.for('react.memo')||patch.object.type!==patch.patchedFunction||
       typeof patch.patchedFunction!=='function'||patch.patchedFunction.__deckyPatch!==patch)return false;
    // YMCC's existing tab-order adapter can wrap patch.original. Match
    // only that exact live chain, not a similar name or function string.
    const inner=patch.original?.__deckyPatch;
    const original=inner?.object===patch&&inner.property==='original'&&inner.hasUnpatched===false&&
      inner.patchedFunction===patch.original?inner.original:patch.original;
    if(typeof original!=='function'||original.__deckyPatch||patch.patchedFunction.__deckyOrig!==patch.original||
       (inner&&patch.original.__deckyOrig!==original))return false;
    const root=dfl.getReactInstance(element);
    if(!root||root.stateNode!==element)return false;
    // Shallow bounded search inside this Steam window only. Never traverse
    // the shared tree, other popups, or React props.
    const nodes=[root],limit=router?10:4;
    let match:any,depth=0,end=1;
    for(let i=0;i<nodes.length;i++){
      if(i===end){++depth;end=nodes.length;}
      const node=nodes[i];
      if(node.tag===4)continue;
      if(node.elementType===patch.object){
        if(match)return false;
        match=node;
        continue;
      }
      if(depth>=limit)continue;
      for(let child=node.child;child;child=child.sibling){
        if(nodes.length>=128)return false;
        nodes.push(child);
      }
    }
    if(!match||match.tag!==15||match.type!==original||match===root)return false;
    const other=match.alternate;
    if(other&&(other.alternate!==match||other.tag!==15||other.elementType!==patch.object||other.type!==original))return false;
    if(![match,other].every(n=>!n||Object.getOwnPropertyDescriptor(n,'type')?.writable))return false;
    const boundary=match.return?.stateNode;
    if(router&&(!boundary||typeof boundary._deckyForceRerender!=='function'||
       win.m_locationPathname!=='/library/home'||win.MenuStore?.GetOpenSideMenu?.()!==0))return false;
    match.type=patch.patchedFunction;
    if(other)other.type=match.type;
    if(router)try{boundary._deckyForceRerender();}catch{
      if(match.type===patch.patchedFunction)match.type=original;
      if(other?.type===patch.patchedFunction)other.type=original;
      return false;
    }
    return true;
  };
  // Like Decky's own router bootstrap, hand the cached instance to
  // the installed official patch. It is not owned by this plugin's lifetime.
  try{attach('MainNavMenu-Rest',hook.qamBrowserViewPatch,false);}catch{/* Incompatible menu. */}
  try{attach('Main',loader.routerHook?.gamepadRouterPatch,true);}catch{/* Incompatible router. */}
}

// Decky 4 binds render before plugin startup. When its registry changes it
// appends the *entire* registry to a partially populated Steam tabs array.
// Invalidate only that renderer's cache, before its update listener runs.
// No render hook, DOM polling, or replacement of the Loader's registry.
function watchQamCache(dfl:any,host:any,hook:any,state:any){
  const bus=state.eventBus;
  if(!bus?.addEventListener||!bus.removeEventListener||!dfl.getReactRoot||!dfl.findInReactTree)return;
  let previous=state.publicState().tabs.slice();
  const providers=new Set<WeakRef<any>>();
  const update=()=>{
    try{
      if(host.__TABS_HOOK_INSTANCE!==hook||hook.qamState!==state)return;
      const entries=state.publicState().tabs;
      if(!Array.isArray(entries))return;
      // A patch-only update can retain the registry but expose stale panels.
      // Revisit only known providers, with no new tree walk on this path.
      if(entries.length!==previous.length||entries.some((v,i)=>v!==previous[i])){
        previous=entries.slice();
        providers.clear();
        const root=dfl.getReactRoot(host.document.getElementById('root'));
        dfl.findInReactTree(root?.stateNode?.current??root,(node:any)=>{
          if(node?.memoizedProps?.deckyQAMState===state)providers.add(new WeakRef(node));
          return false;
        });
      }
      const seen=new Set<any[]>();
      for(const ref of providers){
        const node=ref.deref();
        if(!node){providers.delete(ref);continue;}
        const props=node.memoizedProps;
        if(props?.deckyQAMState!==state)continue;
        const tabs=dfl.findInReactTree(props.children,(child:any)=>Array.isArray(child?.props?.tabs))?.props?.tabs;
        if(!Array.isArray(tabs)||tabs===entries||seen.has(tabs)||!Object.isExtensible(tabs))continue;
        seen.add(tabs);
        const cached=tabs.filter(t=>t?.decky);
        if(!cached.length||!cached.every(t=>t.decky===true&&t.panel?.props?.children?.props?.tab===t))continue;
        const keep=new Set<any>();
        for(const entry of entries){
          const match=cached.find(t=>t.key===entry.id&&t.tab===entry.icon&&
            t.panel.props.children.props.children===entry.content);
          if(!match){keep.clear();break;}
          keep.add(match);
        }
        if(keep.size!==cached.length){
          let write=0;
          for(const tab of tabs)if(!tab?.decky||keep.delete(tab))tabs[write++]=tab;
          tabs.length=write;
        }
      }
    }catch{/* Unknown Steam/Decky trees retain their native path. */}
  };
  const capture={capture:true};
  bus.addEventListener('update',update,capture);
  return ()=>bus.removeEventListener('update',update,capture);
}

// Project one Steam-owned row, not a second settings panel. Its original
// renderer owns the game/slot conditions, hotplug subscription, locale,
// popup window and callback. Never cache an element from another window.
function controllerOrderRow(react:any,dfl:any,host:any){
  const token='#QuickAccess_ReorderControllers_Button';
  const byType=new WeakMap<Function,any>();
  return (panel:any)=>{
    const render=panel?.type;
    if(typeof render!=='function'||!dfl.ButtonItem||!react.memo||!react.Component||
       !react.cloneElement||!host.LocalizationManager?.LocalizeString)return null;
    let Scoped=byType.get(render);
    if(!Scoped){
      if(!Function.prototype.toString.call(render).includes(token))return null;
      // Give each native renderer its own stable React hook lifetime. Only
      // the matched row reconciles; all other settings children stay unmounted.
      const Row=react.memo(function SteamControllerOrder(props:any){
        const sections=render(props)?.props?.children;
        const label=host.LocalizationManager.LocalizeString(token);
        if(!label||label===token||!Array.isArray(sections))return null;
        let found;
        for(const section of sections){
          const rows=section?.props?.children;
          if(!Array.isArray(rows))continue;
          for(const row of rows){
            const button=row?.props?.children;
            if(button?.type!==dfl.ButtonItem||button.props?.children!==label||
               typeof button.props?.onClick!=='function')continue;
            if(found)return null;
            found=row;
          }
        }
        return found??null;
      });
      // An incompatible future Steam tree may remove this row, not the pad tab.
      Scoped=class extends react.Component{
        state={failed:false};
        static getDerivedStateFromError(){return {failed:true};}
        render(){return this.state.failed?null:react.createElement(Row,this.props);}
      };
      byType.set(render,Scoped);
    }
    return react.createElement(Scoped,panel.props);
  };
}

// Decky 4 binds its wrapper at boot. Both of Steam's children receive the
// same tabs array after Decky has appended its providers. Project the same
// order for both children without writing to Steam's shared cache.
function connectSteamTabs(dfl:any,host:any,hook:any,registration:any,current:()=>boolean,gear?:(panel:any)=>any,monitor?:(panel:any)=>any,extra?:ExtraPanels){
  const react=host.SP_REACT;
  if(!react?.createElement||!dfl.createReactTreePatcher||!dfl.afterPatch||!dfl.findInReactTree)return;
  const patches:any[]=[],wrappers=new WeakMap<Function,Function>();
  // v4 invokes a patch first with a transient panel clone, then with the
  // entire tab. Keep the native panel in Steam's cache and prepare one lazy
  // extension per full tab. Only the visible panels child may consume it.
  const settings=dfl.QuickAccessTab?.Settings;
  const orderRow=controllerOrderRow(react,dfl,host);
  const extensions=new WeakMap<object,{panel:any;render:()=>any}>();
  const state=hook.qamState;
  const patchGear=(tab:any)=>{
    try{
      if(!gear||!current()||tab?.key!==4||!tab.panel||tab.decky)return tab;
      const set=state.publicState().patches?.get(4);
      if(!set?.has(patchGear)||set.size!==1)return tab;
      // Only our patch: discard Decky's per-render type shim, which would
      // otherwise remount native controls. Never unwrap another plugin.
      const original=hook.toReplace?.get(4);
      const result=original?{...tab,panel:original}:tab;
      const panel=result.panel;
      extensions.set(result,{panel,render:()=>gear(panel)});
      return result;
    }catch{return tab;}
  };
  let nativeGear=false;
  const detachGear=()=>{
    if(!nativeGear)return;
    nativeGear=false;
    try{if(state.publicState().patches?.get(4)?.has(patchGear))state.removePatch(4,patchGear);}catch{}
  };
  const present=(props:any)=>{
    const tabs=props?.tabs;
    if(!Array.isArray(tabs)||!current()||props.vr===true)return props;
    const index=tabs.findIndex(t=>t?.key===registration.id);
    const own=tabs[index];
    if(!own?.decky||own.tab!==registration.icon||own.panel?.props?.children?.props?.children!==registration.content||
       !tabs.some(t=>t?.key===0)||tabs.some((t,i)=>i!==index&&t?.key===registration.id))return props;
    // The list (including controller navigation) and pages must see the
    // same permutation. Never mutate Steam's cache or promote a foreign tab.
    const perf=dfl.QuickAccessTab?.Perf;
    const priority=[own];
    const soundtrack=dfl.QuickAccessTab?.Soundtrack;
    for(const key of [settings===4?settings:null,YMCC_CONTROLLER_TAB_ID,perf===5?perf:null,soundtrack===7?7:null]){
      if(key===null)continue;
      const matches=tabs.filter(t=>t?.key===key);
      if(matches.length!==1)continue;
      const candidate=matches[0];
      if(key===YMCC_CONTROLLER_TAB_ID){
        const controller=extra?.controller;
        if(controller&&candidate.decky===true&&candidate.tab===controller.icon&&
           candidate.panel?.props?.children?.props?.children===controller.content)priority.push(candidate);
      }else if(!candidate.decky)priority.push(candidate);
    }
    const ordered=priority.every((t,i)=>tabs[i]===t)?tabs:[...priority,...tabs.filter(t=>!priority.includes(t))];
    const view=ordered===tabs?props:{...props,tabs:ordered};
    if(props.bMenuVisible!==true)return view;
    const key=props.activeTab;
    const tab=priority.find(t=>t.key===key);
    if(!tab?.panel)return view;
    // Only the selected controller page receives the original Settings
    // renderer from this very tab array. Leave the Decky provider intact.
    if(key===YMCC_CONTROLLER_TAB_ID&&settings===4){
      try{
        const source=priority.find(t=>t.key===settings)?.panel;
        const nativeOrder=orderRow(source);
        if(!nativeOrder)return view;
        const provider=tab.panel.props.children;
        const content=react.cloneElement(provider.props.children,{nativeOrder});
        const panel=react.cloneElement(tab.panel,null,react.cloneElement(provider,null,content));
        const pages=ordered.slice();
        pages[ordered.indexOf(tab)]={...tab,panel};
        return {...props,tabs:pages};
      }catch{return view;}
    }
    const render=key===4&&settings===4?gear:key===5&&perf===5?monitor:
      key===7&&soundtrack===7?extra?.soundtrack:undefined;
    if(!render)return view;
    try{
      const pages=ordered.slice();
      const extension=key===4&&nativeGear?extensions.get(tab):undefined;
      pages[ordered.indexOf(tab)]={...tab,panel:extension&&extension.panel===tab.panel?extension.render():render(tab.panel)};
      return {...props,tabs:pages};
    }catch{return view;}
  };
  const prepare=(_:unknown,tree:any)=>{
    try{
      if(!current())return tree;
      const panels=dfl.findInReactTree(tree,(n:any)=>Array.isArray(n?.props?.tabs)&&typeof n.props.bMenuVisible==='boolean');
      const list=dfl.findInReactTree(tree,(n:any)=>panels&&n?.props?.tabs===panels.props.tabs&&Object.prototype.hasOwnProperty.call(n.props,'vr'));
      if(!panels||!list||panels===list||list.props.vr||typeof panels.type!=='function'||typeof list.type!=='function')return tree;
      // Never change just the list, leaving the matching page array out of order.
      if(![list,panels].every(n=>Object.getOwnPropertyDescriptor(n,'type')?.writable))return tree;
      for(const node of [list,panels]){
        const original=node.type;
        if(wrappers.get(original)===original)continue;
        let wrapped=wrappers.get(original);
        if(!wrapped){
          wrapped=function YmccQuickTabs(props:any){
            let next=props;
            try{next=present(props);}catch{/* Unsupported Steam trees keep native controls. */}
            return react.createElement(original,next);
          };
          wrappers.set(original,wrapped);wrappers.set(wrapped,wrapped);
        }
        node.type=wrapped;
      }
    }catch{/* Preserve the native menu on a future Steam layout. */}
    return tree;
  };
  for(const patch of new Set([hook.qamBrowserViewPatch,hook.qamEmbeddedPatch])){
    if(!patch||patch.hasUnpatched!==false||patch.property!=='type'||typeof patch.original!=='function')continue;
    try{
      // The browser view can already be bound by Steam. The active Decky
      // patch still reads its original on every render, including embedded.
      const step=dfl.createReactTreePatcher([(tree:any)=>dfl.findInReactTree(tree,(n:any)=>n?.props?.onFocusNavDeactivated)],prepare,'YMCCQuickTabs');
      patches.push(dfl.afterPatch(patch,'original',step));
    }catch{/* Keep the normal Decky registration. */}
  }
  if(gear&&settings===4&&patches.length&&typeof state.addPatch==='function'&&typeof state.removePatch==='function'){
    try{
      const map=state.publicState().patches;
      if(map?.get&&!map.get(4)?.size){
        nativeGear=true;
        state.addPatch(4,patchGear);
        if(!state.publicState().patches?.get(4)?.has(patchGear))detachGear();
      }
    }catch{detachGear();}
  }
  return ()=>{detachGear();for(const p of patches)try{if(p.object?.original===p.patchedFunction)p.unpatch();}catch{}};
}

export function installConsoleTab(dfl: any, host: any, content: any, icon: any, cloneElement?:(element:any,props:any,...children:any[])=>any,gear?:(panel:any)=>any,homeUnattached?:()=>boolean,owner=host.__YMCC_DECKY_FRONTEND__,monitor?:(panel:any)=>any,extra?:ExtraPanels): { active: boolean; controllerActive?:boolean; reconcileMain?():void; panelMissing?:boolean; opened?():void; mounted?(node:Element):void; committed?():void; dispose(): void } {
  const hook=host.__TABS_HOOK_INSTANCE, id=YMCC_CONSOLE_TAB_ID;
  // Decky 4 binds its React renderer before plugins load. Register via
  // QAM state and let Decky own rendering and visibility updates.
  if(typeof hook?.qamState?.publicState==='function'){
    const inactive={active:false,dispose(){}};
    const state=hook.qamState;
    const registration={id,title:'',content,icon};
    const controller=extra?.controller&&{id:YMCC_CONTROLLER_TAB_ID,title:'',...extra.controller};
    const registered=()=>state.publicState()?.tabs;
    let stopped=false,selection:ReturnType<typeof installConsoleDefault>|undefined;
    let unwatch:(()=>void)|undefined,disconnectTabs:(()=>void)|undefined;
    // removeById removes every match. A single foreign or unrecognised
    // entry prevents both removal and repair, including during unload.
    const ownedCount=(entry=registration)=>{
      const tabs=registered();
      if(!Array.isArray(tabs))return -1;
      let count=0;
      for(const tab of tabs)if(tab?.id===entry.id){
        if(tab!==entry)return -1;
        ++count;
      }
      return count;
    };
    const current=()=>!stopped&&host.__TABS_HOOK_INSTANCE===hook&&hook.qamState===state&&ownedCount()===1;
    // v4 can keep the same plugin and mirror while rebuilding its tab list.
    // Wait until synchronous unload/replacement finishes. Reuse the original
    // registration once; an unsuccessful repair must stay visible to native.
    const loader=host.DeckyPluginLoader;
    const reconcileMain=()=>{
      try{
        const binding=host.__YMCC_DECKY_MIRROR__;
        if(!current()||!owner||host.__YMCC_DECKY_FRONTEND__!==owner||owner.active!==true||
           !binding?.runId||binding.revoked===true||host.DeckyPluginLoader!==loader||loader?.tabsHook!==hook||
           !registered()?.some((tab:any)=>tab?.id===999))return;
        reconcileDeckyMain(dfl,host);
      }catch{/* An unavailable popup must never abort plugin startup. */}
    };
    // A second real Decky provider supplies its own visibility context. Its
    // disappearance must never spend the console's recovery allowance.
    const repaired=new Set<number>();
    let queued=false,watching=false;
    const restoreMissing=()=>{
      try{
        if(stopped||queued||typeof host.queueMicrotask!=='function')return;
        const entries=controller?[registration,controller]:[registration];
        const needsRepair=(entry:typeof registration)=>{
          const count=ownedCount(entry);
          return !repaired.has(entry.id)&&count>=0&&count!==1;
        };
        if(!entries.some(needsRepair))return;
        const binding=host.__YMCC_DECKY_MIRROR__,run=binding?.runId;
        const eligible=()=>!stopped&&loader?.tabsHook===hook&&host.DeckyPluginLoader===loader&&
          host.__TABS_HOOK_INSTANCE===hook&&hook.qamState===state&&owner?.active===true&&
          host.__YMCC_DECKY_FRONTEND__===owner&&run&&binding.runId===run&&binding.revoked!==true&&
          host.__YMCC_DECKY_MIRROR__===binding&&registered()?.some((t:any)=>t?.id===999);
        if(!eligible())return;
        queued=true;
        host.queueMicrotask(()=>{
          try{
            for(const entry of entries){
              if(!eligible())return;
              if(!needsRepair(entry))continue;
              repaired.add(entry.id);
              if(ownedCount(entry)>1){
                hook.removeById(entry.id);
                if(!eligible()||ownedCount(entry)!==0)return;
              }
              hook.add(entry);
            }
          }catch{/* A failed add leaves qamReady false. */}
          finally{queued=false;}
        });
      }catch{queued=false;}
    };
    // v4 can retain a registered tab and answer a connection probe without
    // mounting Content. Only a selected, still-open main QAM is a witness.
    let pending:number|undefined,epoch=0;
    let waiting:(()=>void)|undefined;
    const release=()=>{
      if(waiting)host.removeEventListener('ymcc-decky-connection-result',waiting);
      waiting=undefined;
    };
    let missed:{run:string;menu:any;at:number;confirmed:boolean;press?:number}|undefined;
    const cancel=()=>{
      ++epoch;
      release();
      if(pending!==undefined)host.clearTimeout(pending);
      pending=undefined;
    };
    let passive:{menu:any;run:string;press:number;at:number}|undefined;
    // A user may close an empty panel before the native mode reader wakes.
    // Carry a confirmed miss across that close only with separate Home evidence.
    let joint:{win:any;menu:any;binding:any;run:string;frontend:any;at:number}|undefined;
    const committed=()=>{cancel();missed=passive=joint=undefined;if(repaired.size&&current())repaired.clear();};
    const main=()=>dfl.Router?.WindowStore?.GamepadUIMainWindowInstance;
    const binding=()=>host.__YMCC_DECKY_MIRROR__;
    // The icon can mount even when Content never does. Scope evidence to a
    // single real QAM, never count an overlay and a main window together.
    let surface:WeakRef<Element>|undefined,duplicateTimer:number|undefined;
    let duplicate:{run:string;root:WeakRef<Element>}|undefined;
    const stacked=(root?:Element)=>{
      if(!root?.isConnected)return false;
      return root.querySelectorAll('[id="quickaccess_tab_100019"][role="tab"]').length>1||
        root.querySelectorAll('[id="quickaccess_content_100019"][role="tabpanel"]').length>1||
        root.querySelectorAll('[id="quickaccess_content_100019"] .ymcc-decky-sidebar').length>1;
    };
    const confirmedStack=()=>{
      if(!duplicate)return false;
      try{
        if(current()&&binding()?.runId===duplicate.run&&binding()?.revoked!==true&&stacked(duplicate.root.deref()))return true;
      }catch{/* Detached popup. */}
      duplicate=undefined;return false;
    };
    const inspect=(root?:Element)=>{
      try{
        if(!root||duplicateTimer!==undefined||!current()||confirmedStack()||!stacked(root))return;
        const run=binding()?.runId;
        if(!run||binding()?.revoked===true)return;
        duplicateTimer=host.setTimeout(()=>{
          duplicateTimer=undefined;
          try{
            if(!current()||binding()?.runId!==run||binding()?.revoked===true||!stacked(root))return;
            duplicate={run,root:new WeakRef(root)};
            host.console?.info?.('[YMCC:DeckyClient] duplicate-qam-surface');
            host.dispatchEvent(new host.Event('ymcc-decky-connection-result'));
          }catch{/* A detached popup cannot authorize recovery. */}
        },800);
      }catch{/* No DOM evidence from an unknown popup. */}
    };
    const mounted=(node:Element)=>{
      try{
        const root=node.closest('#QuickAccess-Menu');
        if(!root||stopped||typeof WeakRef!=='function')return;
        surface=new WeakRef(root);
        inspect(root);
      }catch{/* Keep normal QAM operation on older Steam builds. */}
    };
    const selected=(win:any,menu:any)=>win?.MenuStore===menu&&win?.IsOverlayWindow?.()===false&&
      win.IsAnyVRWindow?.()===false&&win.BHasMenus?.()===true&&menu?.GetOpenSideMenu()===2&&menu.GetQuickAccessTab()===id;
    const opened=()=>{
      restoreMissing();
      cancel();
      passive=undefined;
      inspect(surface?.deref());
      const ticket=epoch;
      try{
        const win=main(),menu=win?.MenuStore,run=binding()?.runId;
        if(!run||!menu||typeof host.setTimeout!=='function')return;
        const valid=()=>ticket===epoch&&current()&&binding()?.runId===run&&binding()?.revoked!==true&&
          main()===win&&selected(win,menu);
        const started=host.performance.now();
        const check=(second:boolean,fromReply=false)=>{
          if(ticket!==epoch)return;
          pending=undefined;
          try{
            const frontend=host.__YMCC_DECKY_FRONTEND__;
            if(!valid()||frontend?.active!==true)return;
            // A slow opening probe can outlive the render grace. Borrow its
            // completion once, without another probe or polling timer.
            if(frontend.connectionChecking===true){
              if(!fromReply&&typeof host.addEventListener==='function'&&typeof host.removeEventListener==='function'){
                waiting=()=>{
                  if(ticket!==epoch)return;
                  try{
                    if(host.__YMCC_DECKY_FRONTEND__!==frontend||host.performance.now()-started>15000){release();return;}
                    if(frontend.connectionChecking===true)return;
                    release();
                    check(second,true);
                  }catch{release();}
                };
                host.addEventListener('ymcc-decky-connection-result',waiting);
              }
              return;
            }
            if(frontend.connectionVerified!==true)return;
            if(frontend.qamPanelState!=='unobserved'){committed();return;}
            const now=host.performance.now();
            const repeated=missed?.run===run&&missed.menu===menu&&now>=missed.at&&now-missed.at<=15000;
            if(!repeated){
              if(second)return;
              missed={run,menu,at:now,confirmed:false,press:win.m_flLastQuickAccessPressMS};
              pending=host.setTimeout(()=>check(true),1800);
              return;
            }
            if(missed&&!missed.confirmed){
              missed.confirmed=true;
              missed.press=win.m_flLastQuickAccessPressMS;
              missed.at=now;
              joint={win,menu,binding:binding(),run,frontend,at:now};
              host.console?.info?.('[YMCC:DeckyClient] selected-panel-commit-missing');
              if(!fromReply)host.dispatchEvent(new host.Event('ymcc-decky-connection-result'));
            }
          }catch{/* An unavailable menu cannot confirm a missing panel. */}
        };
        // Steam can finish selecting the requested tab *after* OpenSideMenu
        // returns. Require selection at both observations, not at dispatch.
        if(current()&&menu.GetOpenSideMenu()===2)pending=host.setTimeout(()=>check(false),800);
      }catch{/* Leave unknown Steam windows to the regular transport probe. */}
    };
    function dispose(){
      if(stopped)return;
      stopped=true;
      committed();
      try{selection?.dispose();}catch{}
      if(duplicateTimer!==undefined)host.clearTimeout(duplicateTimer);
      duplicate=surface=undefined;
      if(watching)try{state.eventBus.removeEventListener('update',restoreMissing);}catch{}
      try{if(controller&&hook.qamState===state&&ownedCount(controller)>0)hook.removeById(controller.id);}catch{}
      try{if(hook.qamState===state&&ownedCount()>0)hook.removeById(id);}catch{}
      try{disconnectTabs?.();}catch{}
      try{unwatch?.();}catch{}
    }
    try{
      const tabs=registered();
      if(!Array.isArray(tabs)||!tabs.some(t=>t?.id===999)||tabs.some(t=>t?.id===id)||
        typeof hook.add!=='function'||typeof hook.removeById!=='function'||dfl.QuickAccessTab?.Decky!==999)return inactive;
      unwatch=watchQamCache(dfl,host,hook,state);
      hook.add(registration);
      if(controller&&ownedCount(controller)===0)try{hook.add(controller);}catch{/* Leave controller controls in Y. */}
      if(state.eventBus?.addEventListener&&state.eventBus?.removeEventListener){
        state.eventBus.addEventListener('update',restoreMissing);
        watching=true;
      }
      disconnectTabs=connectSteamTabs(dfl,host,hook,registration,current,gear,monitor,extra);
      if(!current()){dispose();return inactive;}
      selection=installConsoleDefault(dfl,host,id,current);
      return {reconcileMain,get active(){return current();},get controllerActive(){return !!controller&&current()&&ownedCount(controller)===1;},opened,mounted,committed,
        get panelMissing(){
          if(confirmedStack())return true;
          if(joint&&homeUnattached){
            try{
              const {win,menu,binding:prior,frontend,at}=joint,age=host.performance.now()-at;
              if(!current()||age<0||age>=30000||main()!==win||win.MenuStore!==menu||binding()!==prior||
                 prior?.runId!==joint.run||prior?.revoked===true||frontend!==host.__YMCC_DECKY_FRONTEND__||frontend.active!==true||
                 frontend.qamPanelState!=='unobserved'||win.IsOverlayWindow?.()!==false||
                 win.IsAnyVRWindow?.()!==false||win.BHasMenus?.()!==true||win.m_locationPathname!=='/library/home'){
                joint=undefined;
              }else if(frontend.connectionChecking!==true&&frontend.connectionVerified===true&&
                       (menu.GetOpenSideMenu()===0||selected(win,menu))&&homeUnattached())return true;
            }catch{joint=undefined;}
          }
          if(!missed?.confirmed){
            // Content can be lost after a successful commit or an opening
            // notification can be missed. Two existing reads must witness
            // the same selected main menu and press, with no intervening
            // commit. No extra timer, DOM scan, or connection request.
            const prior=passive;
            passive=undefined;
            try{
              const win=main(),menu=win?.MenuStore,run=binding()?.runId;
              const press=win?.m_flLastQuickAccessPressMS,front=host.__YMCC_DECKY_FRONTEND__;
              if(!current()||!run||binding()?.revoked===true||!Number.isFinite(press)||!selected(win,menu)||
                 front?.active!==true||front.connectionVerified!==true||front.connectionChecking===true||
                 front.qamPanelState!=='unobserved')return false;
              const now=host.performance.now();
              if(prior&&prior.menu===menu&&prior.run===run&&prior.press===press&&now>=prior.at&&now-prior.at<=45000){
                passive=prior;
                return now-prior.at>=2600;
              }
              passive={menu,run,press,at:now};
            }catch{/* No positive evidence of an open menu. */}
            return false;
          }
          try{
            // A delayed health read may arrive after Steam closed this menu.
            // A past miss cannot speak for a new press or a now-mounted panel.
            const age=host.performance.now()-missed.at,win=main(),front=host.__YMCC_DECKY_FRONTEND__;
            if(age>=0&&age<30000&&missed.run===binding()?.runId&&binding()?.revoked!==true&&
               selected(win,missed.menu)&&(!Number.isFinite(missed.press)||win.m_flLastQuickAccessPressMS===missed.press)&&
               front?.active===true&&front.connectionVerified===true&&front.connectionChecking!==true&&
               front.qamPanelState==='unobserved')return true;
          }catch{/* Retired window. */}
          missed=undefined;return false;
        },dispose};
    }catch{dispose();return inactive;}
  }
  const nativeRender=hook && Object.getPrototypeOf(hook)?.render;
  if(typeof dfl.afterPatch!=='function'||typeof dfl.beforePatch!=='function'||typeof nativeRender!=='function'||
    typeof hook?.render!=='function'||typeof hook.add!=='function'||typeof hook.removeById!=='function'||
    !Array.isArray(hook.tabs)||!hook.tabs.some((t:any)=>t.id===999)||hook.tabs.some((t:any)=>t.id===id)||
    dfl.QuickAccessTab?.Decky!==999||dfl.QuickAccessTab?.Notifications!==0||typeof WeakRef!=='function')return {active:false,dispose(){}};
  const registration={id,title:'',content,icon};
  const owns=()=>hook.tabs.includes(registration);
  const consoleKey=String(id);
  const isConsole=(tab:any,key=String(tab?.key))=>key===consoleKey&&tab?.decky===true;
  const providerProps=(tab:any)=>tab?.panel?.props?.children?.props;
  // Decky's provider compares against its last render. Opposite requests in
  // one batch can lose the second edge. Carry the latest intent per native
  // tab, keeping the existing provider, error boundary and React keys.
  const bindings=new WeakMap<object,{child:any;visible:boolean}>();
  const panelContent=(tab:any)=>{
    const child=providerProps(tab)?.children;
    return child&&bindings.get(tab)?.child===child?content:child;
  };
  const bindVisibility=(tab:any,visible:any)=>{
    if(typeof visible!=='boolean'||!cloneElement||providerProps(tab)?.tab!==tab)return;
    const existing=bindings.get(tab);
    if(existing&&existing.child===providerProps(tab).children){existing.visible=visible;return;}
    if(providerProps(tab).children!==content||Object.isFrozen(tab))return;
    const panel=tab.panel,provider=panel.props.children;
    const binding={child:null as any,visible};
    const child=cloneElement(content,{qamVisibility:{
      read:()=>binding.visible,
      reconcile:(observed:boolean)=>{
        if(observed===binding.visible||!isCurrent()||providerProps(tab)?.children!==binding.child)return;
        try{tab.qAMVisibilitySetter?.(binding.visible);}catch{/* Keep a replacement provider isolated. */}
      }
    }});
    binding.child=child;
    tab.panel=cloneElement(panel,{},cloneElement(provider,{},child));
    bindings.set(tab,binding);
  };
  const isNativeTab=(tab:any)=>tab?.decky===true&&Number.isSafeInteger(tab.key)&&providerProps(tab)?.tab===tab;
  const matches=(tab:any,entry:any)=>entry&&tab.key===entry.id&&tab.title===entry.title&&tab.tab===entry.icon&&panelContent(tab)===entry.content;
  const seen=new WeakSet<any[]>(), receipts:WeakRef<any[]>[]=[];
  let stopped=false,patch:any,before:any;
  const isCurrent=()=>!stopped&&host.__TABS_HOOK_INSTANCE===hook&&owns()&&
    before?.hasUnpatched===false&&patch?.hasUnpatched===false;
  let defaultSelection:{active:boolean;dispose():void}|undefined;
  const remove=(tabs:any[])=>{if(Object.isFrozen(tabs))return;for(let i=tabs.length-1;i>=0;i--)if(isConsole(tabs[i])&&panelContent(tabs[i])===content)tabs.splice(i,1);};
  try {
    hook.add(registration);
    before=dfl.beforePatch(hook,'render',(args:any[])=>{
      const tabs=args[0];if(!isCurrent()||!Array.isArray(tabs)||Object.isFrozen(tabs))return;
      const entries=hook.tabs;
      let next=0,ownCount=0,cached=0,dirty=false;
      for(const tab of tabs){
        if(!tab?.decky)continue;
        if(!isNativeTab(tab))return; // Unknown Loader shape: leave the native render in charge.
        ++cached;
        if(tab.key===id){if(++ownCount!==1||!matches(tab,registration))dirty=true;}
        else {if(entries[next]===registration)++next;if(!matches(tab,entries[next++]))dirty=true;}
      }
      if(cached===0||(!dirty&&ownCount===1&&cached===entries.length))return;

      // The native renderer compares counts only and appends all registrations
      // on mismatch. Restore its cache before that branch can duplicate panels.
      const byId=new Map<number,any>();
      for(const entry of entries){
        if(!Number.isSafeInteger(entry?.id)||byId.has(entry.id))return;
        byId.set(entry.id,entry);
      }
      const keep=new Map<number,any>();
      for(const tab of tabs){
        if(!tab?.decky||keep.has(tab.key)||!matches(tab,byId.get(tab.key)))continue;
        keep.set(tab.key,tab);
      }
      let fresh:any[]=[];
      if(keep.size!==entries.length){
        nativeRender.call(hook,fresh,args[1]); // A scratch array is never mounted.
        if(fresh.length!==entries.length||!fresh.every((tab,i)=>isNativeTab(tab)&&matches(tab,entries[i])))return;
      }
      const repaired:any[]=[];
      let own:any;
      entries.forEach((entry:any,i:number)=>{
        const tab=keep.get(entry.id)??fresh[i];
        if(entry===registration)own=tab;else repaired.push(tab);
      });
      // Keep Steam's own entries and their order. Existing healthy Decky tabs
      // retain the provider's live visibility setter instead of remounting.
      let slot=0,placedOwn=false;
      for(let i=0;i<tabs.length;){
        if(!tabs[i]?.decky){++i;continue;}
        if(tabs[i].key===id){
          if(!placedOwn){tabs[i++]=own;placedOwn=true;}else tabs.splice(i,1);
        }else if(slot<repaired.length)tabs[i++]=repaired[slot++];else tabs.splice(i,1);
      }
      while(slot<repaired.length)tabs.push(repaired[slot++]);
      if(!placedOwn)tabs.push(own);
    });
    patch=dfl.afterPatch(hook,'render',(args:any[],result:any)=>{
      const tabs=args[0];if(!isCurrent()||!Array.isArray(tabs)||Object.isFrozen(tabs))return result;
      try {
        let current:any,owned=0,notifications=0;
        for(const tab of tabs){
          const key=String(tab?.key);
          if(key==='0')++notifications;
          else if(isConsole(tab,key)&&panelContent(tab)===content){current=tab;++owned;}
        }
        if(!owned)return result;
        if(owned===1)bindVisibility(current,args[1]);
        if(!seen.has(tabs)){for(let i=receipts.length-1;i>=0;i--)if(!receipts[i].deref())receipts.splice(i,1);
          if(receipts.length===32){
            // Retire only the oldest array receipt, never the live console.
            // Forget its seen marker so a later render can register it again.
            const oldest=receipts[0].deref();
            if(oldest){remove(oldest);seen.delete(oldest);}
            receipts.shift();
          }
          seen.add(tabs);receipts.push(new WeakRef(tabs));}
        // A missing or duplicate notification anchor forbids reordering,
        // but unloading must still detach our own panel from this array.
        if(notifications!==1)return result;
        if(owned!==1||tabs[0]!==current){remove(tabs);tabs.unshift(current);}
      }catch{/* Unknown Steam layout must not break native QAM. */}
      return result;
    });
    defaultSelection=installConsoleDefault(dfl,host,id,isCurrent);
  }catch{try{defaultSelection?.dispose();}catch{}unpatchRender();try{if(owns())hook.removeById(id);}catch{}return {active:false,dispose(){}};}
  function unpatchRender(){for(const item of [patch,before])try{if(item&&!item.hasUnpatched)item.unpatch();}catch{}}
  function dispose(){if(stopped)return;stopped=true;defaultSelection?.dispose();unpatchRender();
    // A late previous onDismount must not unregister a newer module with our id.
    try{if(owns())hook.removeById(id);}catch{}
    for(const receipt of receipts){const tabs=receipt.deref();if(tabs)try{remove(tabs);}catch{}}receipts.length=0;
  }
  return {get active(){return isCurrent();},dispose};
}
