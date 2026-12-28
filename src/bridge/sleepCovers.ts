import {onBeforeUnmount,ref,shallowReactive,watch,type Ref} from 'vue'
import {libraryBanner} from './libraryBanner'
import {getQuickAppFileIcon} from './quickAppFileIcons'
import {captureSharedPowerPublicationPermit,onSharedPowerLifecycle,sharedPowerPublicationKey} from './powerLifecycleState'

// The Y menu owns artwork selection. Sleep owns only a small, in-memory
// page cache; the journal never stores images and never asks for live games.
export function useSleepCovers(paths:Ref<string[]>) {
  const images=shallowReactive(new Map<string,{url:string;icon:boolean}>())
  const revision=ref(0)
  const permitKey=ref<string>()
  const clear=()=>{images.clear();revision.value++}
  const off=onSharedPowerLifecycle(p=>{permitKey.value=sharedPowerPublicationKey(p)},{observePublicationRevision:true})
  window.addEventListener('customSteamLibrary:closed',clear)
  onBeforeUnmount(()=>{off();window.removeEventListener('customSteamLibrary:closed',clear);images.clear()})
  const key=(path:string)=>path.replace(/\//g,'\\').toLowerCase()
  function store(id:string,url:string,icon=false){
    images.set(id,{url,icon})
    const visible=new Set(paths.value.map(key))
    let size=0
    for(const v of images.values())size+=v.url.length
    for(const [k,v] of images){
      if(images.size<=8&&size<=12*1024*1024)break
      if(!visible.has(k)){images.delete(k);size-=v.url.length}
    }
  }
  watch([()=>JSON.stringify(paths.value),permitKey,revision],([,scope],_,cleanup)=>{
    const power=scope&&captureSharedPowerPublicationPermit()
    if(!power||!paths.value.length){
      // Missing/temporary reads can be retried on the next real activation.
      for(const [k,v] of images)if(!v.url)images.delete(k)
      return
    }
    let valid=true
    const current=()=>valid&&power.current()
    // Coalesce initial Ready publications and rapid paging. Never issue
    // work from a retired scope, even when the same page becomes visible.
    const handle=window.setTimeout(async ()=>{
      for(const path of paths.value){
        if(!current())return
        const id=key(path)
        if(!path||images.has(id))continue
        const url=await libraryBanner(path,current,power).catch(()=>undefined)
        if(!current())return
        if(url){store(id,url);continue}
        // Local executable only. Use the bounded Quick Apps reader, never
        // rescan a game folder or derive a filename from a display title.
        const icon=/^[a-z]:[\\/].+\.exe$/i.test(path)?await getQuickAppFileIcon(path):null
        if(!current())return
        store(id,icon||'',!!icon)
      }
    },90)
    cleanup(()=>{valid=false;window.clearTimeout(handle)})
  },{immediate:true})
  return {
    image:(path:string)=>images.get(key(path))?.url,
    icon:(path:string)=>images.get(key(path))?.icon,
    broken:(path:string)=>{if(path)store(key(path),'')}
  }
}
