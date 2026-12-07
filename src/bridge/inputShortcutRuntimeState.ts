import {onBeforeUnmount,onMounted,readonly,shallowRef,watch} from 'vue';
import {invoke,on} from './ipc';
import {isControllerPersona,type ControllerPersona} from './controllerPersona';
import {getSharedPowerLifecycle,isUiPowerReady,onSharedPowerLifecycle,requestSharedPowerLifecycleReconcile,type SharedPowerLifecycleSnapshot} from './powerLifecycleState';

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
  let queued:ReadIntent|undefined,reading:(ReadIntent&{controller:AbortController})|undefined;
  const retire=()=>{const old=reading;queued=reading=undefined;failed=false;old?.controller.abort();};
  const refresh=(canRetainConfirmation=true)=>{
    if(!active||!scope||queued)return;
    const intent=queued={rechecked:false,canRetainConfirmation};
    queueMicrotask(()=>{
      if(queued!==intent)return;
      queued=undefined;
      const origin=scope;
      if(!active||!origin||reading||observationKey(getSharedPowerLifecycle())!==origin)return;
      const read=reading={...intent,controller:new AbortController()};
      failed=false;
      const current=()=>active&&reading===read&&scope===origin&&observationKey(getSharedPowerLifecycle())===origin;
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
        .then(value=>finish(decode(value)),()=>finish(null))
        .finally(()=>{if(reading===read)reading=undefined;});
    });
  };
  const offPower=onSharedPowerLifecycle(power=>{
    const next=observationKey(power);
    if(!active||next===scope)return;
    scope=next;repairRequested=false;retire();state.value=null;refresh();
  },{observeSuspendSerial:true,observeNotificationSequence:true,onReadyRecheck:power=>{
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
