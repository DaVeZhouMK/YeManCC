import {onBeforeUnmount,onMounted,readonly,shallowRef,watch} from 'vue';
import {invoke,on} from './ipc';
import {isControllerPersona,type ControllerPersona} from './controllerPersona';
import {beginSharedPowerLifecycleReadback,getSharedPowerLifecycle,isUiPowerReady,onSharedPowerLifecycle,requestSharedPowerLifecycleReconcile,type SharedPowerLifecycleSnapshot} from './powerLifecycleState';

export interface InputShortcutRuntimeSnapshot {
  active:boolean;persona:ControllerPersona;virtualEnabled:boolean;gyroEnabled:boolean;
}
const state=shallowRef<InputShortcutRuntimeSnapshot|null>(null);
let owners=0,stop:(()=>void)|undefined;
function decode(raw:unknown):InputShortcutRuntimeSnapshot|null {
  const value=raw as Partial<InputShortcutRuntimeSnapshot>|null;
  if(!value||!isControllerPersona(value.persona)||typeof value.active!=='boolean'||typeof value.virtualEnabled!=='boolean'||typeof value.gyroEnabled!=='boolean'){
    return null;
  }
  return {active:value.active,persona:value.persona,virtualEnabled:value.virtualEnabled,gyroEnabled:value.gyroEnabled};
}
function observationKey(power:SharedPowerLifecycleSnapshot|null):string|undefined {
  if(!power||!isUiPowerReady(power))return;
  return JSON.stringify([power.generation,power.suspendSerial,power.observedNotificationSequence,power.admissionRevision]);
}
function observeRuntime():()=>void {
  type ReadIntent={rechecked:boolean;canRetainConfirmation:boolean};
  let active=true,scope:string|undefined,failed=false,repairRequested=false;
  let publicationRevision: number | undefined;
  let queued:ReadIntent|undefined,reading:(ReadIntent&{controller:AbortController})|undefined;
  const retire=()=>{const old=reading;queued=reading=undefined;failed=false;old?.controller.abort();};
  const refresh=(canRetainConfirmation=true)=>{
    if(!active||!scope||queued)return;
    const intent=queued={rechecked:false,canRetainConfirmation};
    queueMicrotask(()=>{
      if(queued!==intent)return;
      queued=undefined;
      const origin=scope;
      const originPower=getSharedPowerLifecycle();
      if(!active||!origin||reading||!originPower||observationKey(originPower)!==origin||
        originPower.publicationRevision!==publicationRevision)return;
      const read=reading={...intent,controller:new AbortController()};
      failed=false;
      const current=()=>{
        const live=getSharedPowerLifecycle();
        return active&&reading===read&&scope===origin&&observationKey(live)===origin&&
          live?.publicationRevision===originPower.publicationRevision;
      };
      const finish=(value:InputShortcutRuntimeSnapshot|null)=>{
        if(!current())return;
        reading=undefined;failed=value===null;
        state.value=value;
        if(!failed||!active||scope!==origin||observationKey(getSharedPowerLifecycle())!==origin)return;
        if(read.rechecked){repairRequested=true;refresh(false);}
        else if(!repairRequested){
          repairRequested=true;
          requestSharedPowerLifecycleReconcile('input-shortcut-runtime-read-failed');
        }
      };
      void invoke<unknown>('input.shortcutRuntime.get',{},{signal:read.controller.signal,timeoutMs:3000})
        .then(async raw=>{
          if(!current())return;
          const value=decode(raw);
          if(value?.active){
            // Native can cross a sleep boundary before the renderer receives its notice.
            const accept=beginSharedPowerLifecycleReadback({confirmReady:true});
            const fact=await invoke<SharedPowerLifecycleSnapshot>('power.lifecycle',{},
              {signal:read.controller.signal,timeoutMs:3000});
            if(!current())return;
            accept(fact);
            if(fact?.known!==true||!isUiPowerReady(fact)||
              fact.generation!==originPower.generation||fact.suspendSerial!==originPower.suspendSerial||
              fact.observedNotificationSequence!==originPower.observedNotificationSequence||
              typeof fact.publicationRevision!=='number'||!Number.isSafeInteger(fact.publicationRevision)||
              fact.publicationRevision!==originPower.publicationRevision){
              finish(null);
              return;
            }
          }
          finish(value);
        })
        .catch(()=>finish(null))
        .finally(()=>{if(reading===read)reading=undefined;});
    });
  };
  const offPower=onSharedPowerLifecycle(power=>{
    const next=observationKey(power);
    if(!active)return;
    const nextPublication=next===undefined?undefined:power.publicationRevision;
    const scopeChanged=next!==scope;
    if(!scopeChanged&&nextPublication===publicationRevision)return;
    scope=next;
    publicationRevision=nextPublication;
    if(!scopeChanged&&!queued&&!reading&&!failed)return;
    repairRequested=false;
    retire();
    if(scopeChanged)state.value=null;
    refresh();
  },{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true,onReadyRecheck:power=>{
    if(!active||!scope||observationKey(power)!==scope)return;
    const intent=reading??queued;
    if(intent){
      if(intent.canRetainConfirmation)intent.rechecked=true;
    }else if(failed)refresh(false);
  }});
  // Native events carry no sleep stamp. Only the current read may publish.
  const offRuntime=on('input.shortcutRuntime',()=>{
    // New runtime evidence can need its own readback in the same power scope.
    repairRequested=false;
    retire();state.value=null;refresh();
  });
  return ()=>{active=false;scope=undefined;retire();offRuntime();offPower();};
}
function retainRuntime():()=>void {
  if(++owners===1)stop=observeRuntime();
  let retained=true;
  return ()=>{
    if(!retained)return;retained=false;if(--owners)return;
    // Aborting the old read can synchronously mount a new owner.
    const retired=stop;
    stop=undefined;
    try{state.value=null;}finally{retired?.();}
  };
}
export function onInputShortcutRuntime(listener:(value:InputShortcutRuntimeSnapshot|null)=>void):()=>void {
  const release=retainRuntime();
  const unwatch=watch(state,listener,{immediate:true,flush:'sync'});
  return ()=>{unwatch();release();};
}
// All consumers share one observer and one current read.
export function useInputShortcutRuntime(){
  let release:(()=>void)|undefined;
  onMounted(()=>{release??=retainRuntime();});
  onBeforeUnmount(()=>{release?.();release=undefined;});
  return readonly(state);
}
