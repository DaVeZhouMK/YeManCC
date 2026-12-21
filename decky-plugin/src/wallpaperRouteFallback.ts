// Public Decky global mount for the native Home before the normal route patch mounts.
export function installWallpaperRouteFallback({host,react:React,reactDom,ui,routerHook,homeRootClass,Surface,isDisposed,trace,watchHomeMount,watchForegroundHint}:any):()=>void {
  const name='YMCCSteamWallpaperRouteFallback',route='[data-ymcc-wallpaper-route]';
  const cleanups=new Set<(clear?:boolean)=>void>();let stopped=false;
  const disposed=()=>stopped||isDisposed();
  const note=(stage:string)=>{try{trace(stage,{page:'/library/home'});}catch{}};
  if(disposed()||typeof routerHook?.addGlobalComponent!=='function'||typeof routerHook?.removeGlobalComponent!=='function'||
    typeof reactDom?.createPortal!=='function'||typeof ui?.findSP!=='function'||!/^[A-Za-z0-9_-]{1,100}$/.test(homeRootClass||''))return()=>{};
  function Global(){
    const anchor=React.useRef(null),selected=React.useRef(null),[root,setRoot]=React.useState(null);
    const portal=React.useMemo(()=>root?reactDom.createPortal(React.createElement('div',{
      'data-ymcc-wallpaper-fallback-route':'/library/home',style:{display:'contents'}
    },React.createElement(Surface,{page:'/library/home',routeRoot:root})),root):null,[root]);
    React.useEffect(()=>{
      const doc=anchor.current?.ownerDocument,view=doc?.defaultView;
      if(!doc||!view||disposed())return;
      const Observer=view.MutationObserver||host?.MutationObserver;
      if(typeof Observer!=='function')return;
      let dead=false,wide=false,firstRoot=false,unknownDiscovered=false,historyOwner:any,unlisten:(()=>void)|undefined;
      let unwatchHomeMount:(()=>void)|undefined,unwatchForegroundHint:(()=>void)|undefined,scopes:any[]=[];
      let hiddenStyles:MutationObserver|null=null;
      let hiddenStyleScopes=new Set<Element>();
      let cachedRoots:Element[]=[];
      const candidateSelector='.'+homeRootClass+','+route,styleSelector='style,link[rel~="stylesheet"]';
      const insertionSelector=candidateSelector+','+styleSelector;
      const publish=(next:any)=>{
        if(selected.current===next)return;
        selected.current=next;setRoot((prior:any)=>prior===next?prior:next);
        note(next?'fallback-mounted':'fallback-cleared');
      };
      const shown=(element:any)=>{
        if(!element?.isConnected)return false;
        try{for(let node=element;node;node=node.parentElement){
          const css=view.getComputedStyle(node);
          if(node.hidden||css.display==='none'||css.visibility==='hidden'||css.visibility==='collapse')return false;
        }}catch{return false;}return true;
      };
      const observer=new Observer((records:MutationRecord[])=>{
        if(!wide||cachedRoots.some(node=>!node.isConnected)){check();return;}
        const selector=cachedRoots.length?insertionSelector:candidateSelector;
        // Waiting for a cached root is not a reason to rescan on unrelated DOM churn.
        for(const record of records){
          if(record.type==='attributes'){
            const node=record.target as Element;
            if(node.isConnected&&node.matches(candidateSelector)){check();return;}
            continue;
          }
          if(cachedRoots.length&&(cachedRoots.some(node=>node.contains(record.target))||
            (record.target.nodeType===1&&(record.target as Element).matches(styleSelector)))){check();return;}
          for(let i=0;i<record.addedNodes.length;++i){
            const node=record.addedNodes[i];if(node.nodeType!==1||!node.isConnected)continue;
            const element=node as Element;
            if(element.matches(selector)||element.querySelector(selector)){check();return;}
          }
          if(!cachedRoots.length)continue;
          for(let i=0;i<record.removedNodes.length;++i){
            const node=record.removedNodes[i];if(node.nodeType!==1)continue;
            const element=node as Element;
            if(element.matches(styleSelector)||element.querySelector(styleSelector)){check();return;}
          }
        }
      });
      function watchHiddenStyles(roots:Element[]|undefined){
        if(!roots?.length){
          if(hiddenStyles){hiddenStyles.disconnect();hiddenStyles=null;hiddenStyleScopes.clear();}
          return;
        }
        const next=new Set<Element>();
        for(const root of roots)for(let node:Element|null=root;node&&!next.has(node);node=node.parentElement)next.add(node);
        if(next.size===hiddenStyleScopes.size&&[...next].every(node=>hiddenStyleScopes.has(node)))return;
        // A cached Home can become visible through CSS alone. Watch its chain,
        // not descendants or unrelated style changes in the whole document.
        const watcher=hiddenStyles??=new Observer(check);
        watcher.disconnect();hiddenStyleScopes=next;
        for(const node of next)watcher.observe(node,{attributes:true,attributeFilter:['class','style','hidden']});
      }
      function bind(roots:any[],wait:boolean,cached:Element[]=[]){
        cachedRoots=cached;
        watchHiddenStyles(cachedRoots);
        const empty=wait&&cachedRoots.length===0;
        const next:any[]=[];
        if(wait){const body=doc.body||doc.documentElement;if(body)next.push(body);}
        else for(const root of roots)for(let node=root;node;node=node.parentNode)if(!next.includes(node))next.push(node);
        if(wide===wait&&firstRoot===empty&&scopes.length===next.length&&scopes.every((node,index)=>node===next[index]))return;
        observer.disconnect();wide=wait;firstRoot=empty;scopes=next;
        for(const node of scopes)observer.observe(node,empty?{childList:true,subtree:true,attributes:true,attributeFilter:['class','data-ymcc-wallpaper-route']}:{childList:true,subtree:wait});
      }
      function clear(clearPortal=true){
        if(dead)return;dead=true;observer.disconnect();scopes=[];cachedRoots=[];
        watchHiddenStyles(undefined);
        unwatchHomeMount?.();unwatchHomeMount=undefined;
        unwatchForegroundHint?.();unwatchForegroundHint=undefined;
        bindHistory(undefined);
        doc.removeEventListener('focusin',check,true);doc.removeEventListener('visibilitychange',check);
        view.removeEventListener('focus',check);view.removeEventListener('pageshow',check);view.removeEventListener('pagehide',retire);
        cleanups.delete(clear);if(clearPortal)publish(null);
      }
      // The global may still be waiting for Home when its document is replaced.
      function retire(event:PageTransitionEvent){if(event.isTrusted&&event.persisted===false)clear(false);}
      function bindHistory(history:any){
        if(history===historyOwner)return;
        try{unlisten?.();}catch{}unlisten=undefined;historyOwner=history;
        try{const off=history?.listen?.(check);if(typeof off==='function')unlisten=off;}catch{}
      }
      function scan(fromHint=false){
        if(dead)return;if(disposed()){clear();return;}
        let pathname:any,history:any;
        try{const main=ui.Router?.WindowStore?.GamepadUIMainWindowInstance;pathname=main?.m_locationPathname;history=main?.m_history;}catch{}
        const home=pathname==='/library/home';
        if(fromHint&&(!home||doc.visibilityState==='hidden'))return;
        bindHistory(history);
        if(typeof pathname==='string'&&pathname.length>0&&!home){publish(null);bind([],false);return;}
        // The surface handles playback visibility. Rediscover the current Home
        // on visibilitychange instead of scanning its hidden document.
        if(doc.visibilityState==='hidden'){bind([],false);return;}
        let eligible=false;try{eligible=ui.findSP()?.document===doc;}catch{}
        if(!eligible){publish(null);bind([],false);return;}
        if(!home&&unknownDiscovered){
          const current=selected.current;
          if(current&&(!shown(current)||current.closest(route)))publish(null);
          bind(selected.current?[selected.current]:[],false);return;
        }
        if(!home)unknownDiscovered=true;
        const homes:any[]=Array.from(doc.getElementsByClassName(homeRootClass));
        const routes:any[]=Array.from(doc.querySelectorAll(route));
        const visible=homes.filter(shown),normal=routes.filter(shown);
        const nativeHomeRoot=visible.length===1?visible[0]:null;
        publish(nativeHomeRoot&&!nativeHomeRoot.closest(route)&&normal.length===0?nativeHomeRoot:null);
        // Visible roots only need direct changes; hidden cached routes do not end the insertion wait.
        // A visible normal route owns playback and also ends the broad insertion wait.
        const waiting=home&&visible.length===0&&normal.length===0;
        // Separate cached branches can exchange ownership through CSS alone.
        const overlap=routes.length>0&&homes.some(root=>!root.closest(route));
        bind(visible.length?visible:normal.slice(0,1),waiting,waiting||overlap?[...homes,...routes]:undefined);
      }
      function check(){scan();}
      cleanups.add(clear);
      // The normal patch may mount inside a sibling subtree outside our narrow observer.
      unwatchHomeMount=watchHomeMount?.((mountedDoc:Document)=>{if(mountedDoc===doc)check();});
      // The shared foreground hint can arrive after Steam silently publishes a
      // cached Home. Do not add a DOM observer on unknown/off-route pages.
      unwatchForegroundHint=watchForegroundHint?.(()=>{
        if(anchor.current?.isConnected&&!selected.current?.isConnected)scan(true);
      },()=>anchor.current?.isConnected?doc:undefined);
      doc.addEventListener('focusin',check,true);doc.addEventListener('visibilitychange',check);
      view.addEventListener('focus',check);view.addEventListener('pageshow',check);view.addEventListener('pagehide',retire);
      check();return()=>clear(false);
    },[]);
    return React.createElement('span',{ref:anchor,style:{display:'contents'}},portal);
  }
  function dispose(){
    if(stopped)return;stopped=true;
    let failed=false,firstError:unknown;
    for(const release of [...[...cleanups].map(clear=>()=>clear()),()=>routerHook.removeGlobalComponent(name)]){
      try{release();}catch(error){if(!failed){failed=true;firstError=error;}}
    }
    if(failed)throw firstError;
  }
  // addGlobalComponent can throw after committing the root. Retire that root
  // and its local observations even when installation cannot return a disposer.
  try{routerHook.addGlobalComponent(name,Global);note('fallback-installed');return dispose;}
  catch(error){try{dispose();}catch{}throw error;}
}
