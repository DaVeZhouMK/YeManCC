// Select the console when the user opens QAM. No menu/window is opened during installation.
// Uses Steam's existing selector with open=false; its toggle still owns opening and closing.
export function installConsoleDefault(dfl:any,host:any,id:number,owns:()=>boolean):{active:boolean;dispose():void} {
  const inactive={active:false,dispose(){}};
  if(typeof dfl.beforePatch!=='function'||dfl.SideMenu?.QuickAccess!==2||dfl.SideMenu?.None!==0||dfl.QuickAccessTab?.Decky!==999)return inactive;
  const stores=dfl.Router?.WindowStore, primary=stores?.GamepadUIMainWindowInstance??stores?.SteamUIWindows?.[0];
  const prototype=primary?.MenuStore&&Object.getPrototypeOf(primary.MenuStore);
  const toggle=Object.getOwnPropertyDescriptor(prototype??{},'ToggleSideMenu');
  if(!prototype||typeof toggle?.value!=='function'||!toggle.writable||!toggle.configurable||
    !['GetOpenSideMenu','GetQuickAccessTab','OpenQuickAccessMenu','OpenSideMenu','CloseSideMenus'].every(k=>typeof prototype[k]==='function'))return inactive;
  // Verify the currently exposed Steam route rather than trusting a method name alone.
  const source=String(toggle.value);
  if(!['GetOpenSideMenu','OpenSideMenu','CloseSideMenus'].every(k=>source.includes(k)))return inactive;
  let stopped=false;const patches:any[]=[];
  const checkable=(menu:any)=>{
    try{return !stopped&&Object.getPrototypeOf(menu)===prototype&&menu.m_Instance?.MenuStore===menu&&
      menu.m_Instance?.IsGamepadUIWindow?.()===true&&menu.m_Instance?.IsAnyVRWindow?.()===false&&
      !(menu.m_cSuppressRequests>0)&&typeof menu.OpenQuickAccessMenu==='function';}catch{return false;}
  };
  const eligible=(menu:any)=>{try{return checkable(menu)&&owns();}catch{return false;}};
  const fallbackWindow=()=>dfl.Router?.WindowStore?.GamepadUIMainWindowInstance??dfl.Router?.WindowStore?.SteamUIWindows?.[0];
  const navigationWindow=()=>{
    let windowInstance:any;
    try{windowInstance=host.SteamUIStore?.GetFocusedWindowInstance?.();}catch{}
    // Same fallback used by the pinned Decky Navigation implementation.
    return windowInstance??fallbackWindow();
  };
  const select=(menu:any)=>{if(menu.GetQuickAccessTab()!==id)menu.OpenQuickAccessMenu(id,false);};
  try{
    patches.push(dfl.beforePatch(prototype,'ToggleSideMenu',function consoleDefaultToggle(this:any,args:any[]){
      try{
        if(args[0]!==dfl.SideMenu.QuickAccess||!eligible(this)||this.GetOpenSideMenu()===dfl.SideMenu.QuickAccess)return;
        // undefined means toggle; false explicitly asks to close. Neither changes the original operation.
        if(args[1]!==undefined&&args[1]!==true)return;
        select(this);
      }catch{/* Preserve Steam's normal toggle when selection cannot be confirmed. */}
    }));
  }catch{dispose();return inactive;}
  // Observe the real MenuStore transition once, below Toggle and Navigation.
  // Checking a connection does not require owning the console or selecting it.
  // A missing patch API keeps the original selection-only behavior intact.
  const open=Object.getOwnPropertyDescriptor(prototype,'OpenSideMenu');
  let observing=false;
  type NavigationRequest={window?:any;tabRequest:boolean};
  let navigationOpen:NavigationRequest|null=null;
  // Observe only this synchronous Decky navigation. A different window may
  // call MenuStore directly from inside the focus resolver.
  const observeReceiver=(request:NavigationRequest)=>{
    try{
      const store=host.SteamUIStore,key='GetFocusedWindowInstance';
      const own=Object.getOwnPropertyDescriptor(store??{},key);
      const descriptor=own??(store&&Object.getOwnPropertyDescriptor(Object.getPrototypeOf(store)??{},key));
      if(typeof descriptor?.value==='function'&&descriptor.configurable&&descriptor.writable&&(own||Object.isExtensible(store))){
        let resolving=false;
        const focus=dfl.replacePatch(store,key,function consoleFocus(this:any,args:any[]){
          if(this!==store||navigationOpen!==request||resolving)return dfl.callOriginal;
          resolving=true;
          let focused;
          try{return focused=Reflect.apply(focus.original,this,args);}
          finally{
            if(navigationOpen===request){
              try{request.window=focused??fallbackWindow();}catch{}
            }
            resolving=false;
          }
        });
        return ()=>{
          focus.unpatch();
          // Decky's patcher restores by assignment. Do not mask an inherited
          // resolver or remove a replacement another owner installed meanwhile.
          if(!own&&Object.getOwnPropertyDescriptor(store,key)?.value===descriptor.value)Reflect.deleteProperty(store,key);
        };
      }
    }catch{/* A bound resolver can still supply a conservative target. */}
    try{request.window=navigationWindow();}catch{}
  };
  if(typeof dfl.replacePatch==='function'&&typeof dfl.callOriginal==='symbol'&&
     typeof open?.value==='function'&&open.writable&&open.configurable){
    const opening=new WeakSet<object>();
    try{
      const observation:{original:Function}=dfl.replacePatch(prototype,'OpenSideMenu',function consoleCheckOpen(this:any,args:any[]){
        let alreadyOpen:boolean;
        try{
          if(args[0]!==dfl.SideMenu.QuickAccess||!checkable(this)||opening.has(this))return dfl.callOriginal;
          alreadyOpen=this.GetOpenSideMenu()===dfl.SideMenu.QuickAccess;
          if(alreadyOpen&&
              !(navigationOpen?.tabRequest&&navigationOpen.window===this.m_Instance))return dfl.callOriginal;
        }catch{return dfl.callOriginal;}
        // Only the outer observation owns the transition. Release it even
        // when Steam throws; a nested call cannot overwrite its start state.

        opening.add(this);
        let result:any;
        try{
          try{
            if(navigationOpen&&navigationOpen.window===this.m_Instance){
              const {tabRequest}=navigationOpen;
              navigationOpen=null;
              const tab=tabRequest?this.GetQuickAccessTab():undefined;
              if((tab===undefined||tab===dfl.QuickAccessTab.Decky)&&owns())select(this);
            }
          }catch{/* Preserve Steam's opening. */}
          result=Reflect.apply(observation.original,this,args);
        }
        finally{opening.delete(this);}
        try{
          if(!alreadyOpen&&checkable(this)&&this.GetOpenSideMenu()===dfl.SideMenu.QuickAccess&&
            typeof host.dispatchEvent==='function'&&typeof host.Event==='function'){
            const event=new host.Event('ymcc-decky-connection-check');
            try{event.ymccMainMenu=this===dfl.Router?.WindowStore?.GamepadUIMainWindowInstance?.MenuStore;}catch{}
            host.dispatchEvent(event);
          }
        }catch{/* Observation must never change Steam's action or its return value. */}
        return result;
      });
      patches.push(observation);
      observing=true;
    }catch{/* Preserve the selection-only hooks. */}
  }
  try{
    const navigation=dfl.Navigation;
    let scoped=observing;
    for(const name of ['OpenQuickAccessMenu','OpenSideMenu']){
      const descriptor=Object.getOwnPropertyDescriptor(navigation??{},name);
      if(typeof descriptor?.value!=='function'||!descriptor.writable||!descriptor.configurable){scoped=false;continue;}
      const generic=name==='OpenSideMenu';
      const before=(args:any[])=>{
        try{
          if(generic?args[0]!==dfl.SideMenu.QuickAccess:args[0]!==undefined&&args[0]!==dfl.QuickAccessTab.Decky)return;
          const menu=navigationWindow()?.MenuStore;if(!eligible(menu))return;
          if(generic){
            if(menu.GetOpenSideMenu()!==dfl.SideMenu.QuickAccess)select(menu);
          }else args[0]=id;
        }catch{/* Unknown focused windows keep the original navigation. */}
      };
      if(scoped){
        // Decky resolves the receiver once per opening. A nested tab
        // request masks the outer selection until its own navigation returns.
        try{
          const route:{original:Function}=dfl.replacePatch(navigation,name,function consoleNavigate(this:any,args:any[]){
            const previous=navigationOpen;
            // Let Decky resolve focus just once. Steam applies a requested
            // tab before entering OpenSideMenu on that same receiver.
            const wantsConsole=generic?args[0]===dfl.SideMenu.QuickAccess:
              args[0]===undefined||args[0]===dfl.QuickAccessTab.Decky;
            const request=!stopped&&wantsConsole?{tabRequest:!generic}:null;
            navigationOpen=request;
            const release=request&&observeReceiver(request);
            try{

              return Reflect.apply(route.original,this,args);
            }finally{
              navigationOpen=previous;
              try{release?.();}catch{}
            }
          });
          patches.push(route);
          continue;
        }catch{scoped=false;}
      }
      patches.push(dfl.beforePatch(navigation,name,before));
    }
  }catch{dispose();return inactive;}
  function dispose(){if(stopped)return;stopped=true;for(const patch of patches.reverse())try{patch.unpatch();}catch{}patches.length=0;}
  // Consume only the same still-open main menu. Never toggle, reopen, or
  // overwrite a tab that the user has selected while the plugin was loading.
  try{
    const pending=host.__YMCC_PENDING_MAIN_QAM__;
    if(pending&&Reflect.deleteProperty(host,'__YMCC_PENDING_MAIN_QAM__')){
      const bridge=host.__YMCC_DECKY_MIRROR__,menu=primary.MenuStore;
      const age=host.performance.now()-pending.stamp,wallAge=host.Date.now()-pending.wall;
      const active=host.SteamUIStore?.ActiveWindowInstance;
      if(age>=0&&age<=1500&&wallAge>=0&&wallAge<=1500&&bridge?.runId&&pending.runId===bridge.runId&&bridge.revoked!==true&&
         (active==null||active===primary)&&pending.menu.deref()===menu&&primary===stores.GamepadUIMainWindowInstance&&
         host.SteamUIStore?.WindowStore?.GamepadUIMainWindowInstance===primary&&
         host.SteamUIStore.GetShowingLockScreen?.()===false&&primary.IsOverlayWindow?.()===false&&
         primary.BHasMenus?.()===true&&eligible(menu)&&menu.GetOpenSideMenu()===dfl.SideMenu.QuickAccess&&
         menu.GetQuickAccessTab()===pending.tab&&primary.m_flLastQuickAccessPressMS===pending.stamp)
        menu.OpenQuickAccessMenu(id,false);
    }
  }catch{/* Unknown hosts retain Steam's selection. */}
  return {get active(){return !stopped&&owns();},dispose};
}
