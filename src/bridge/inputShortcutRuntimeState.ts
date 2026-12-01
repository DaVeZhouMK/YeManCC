import {onBeforeUnmount,onMounted,readonly,shallowRef,watch} from 'vue';
import {invoke,on} from './ipc';
import {isControllerPersona,type ControllerPersona} from './controllerPersona';
import {getSharedPowerLifecycle,isUiPowerReady,onSharedPowerLifecycle,type SharedPowerLifecycleSnapshot} from './powerLifecycleState';

export interface InputShortcutRuntimeSnapshot {
  active:boolean;persona:ControllerPersona;virtualEnabled:boolean;gyroEnabled:boolean;
}
const state=shallowRef<InputShortcutRuntimeSnapshot|null>(null);
let owners=0,stop:(()=>void)|undefined;
function accept(raw:unknown):void {
  const value=raw as Partial<InputShortcutRuntimeSnapshot>|null;
  if(!value||!isControllerPersona(value.persona)||typeof value.active!=='boolean'||typeof value.virtualEnabled!=='boolean'||typeof value.gyroEnabled!=='boolean'){
    state.value=null;return;
  }
  state.value={active:value.active===true,persona:value.persona,virtualEnabled:value.virtualEnabled,gyroEnabled:value.gyroEnabled};
}
function observationKey(power:SharedPowerLifecycleSnapshot|null):string|undefined {
  if(!power||!isUiPowerReady(power))return;
  return JSON.stringify([power.generation,power.suspendSerial,power.observedNotificationSequence,power.admissionRevision]);
}
function observeRuntime():()=>void {
  let active=true,scope:string|undefined,queued=false,failed=false;
  let reading:{controller:AbortController;rechecked:boolean}|undefined;
  const retire=()=>{const old=reading;reading=undefined;failed=false;old?.controller.abort();};
  const refresh=()=>{
    if(!active||!scope||queued)return;
    queued=true;
    queueMicrotask(()=>{
      queued=false;
      const origin=scope;
      if(!active||!origin||reading||observationKey(getSharedPowerLifecycle())!==origin)return;
      const read=reading={controller:new AbortController(),rechecked:false};
      failed=false;
      const current=()=>active&&reading===read&&scope===origin&&observationKey(getSharedPowerLifecycle())===origin;
      void invoke<InputShortcutRuntimeSnapshot>('input.shortcutRuntime.get',{},{signal:read.controller.signal}).then(value=>{
        if(!current())return;
        reading=undefined;accept(value);
      },()=>{
        if(!current())return;
        reading=undefined;failed=true;
        if(read.rechecked)refresh();
      }).finally(()=>{if(reading===read)reading=undefined;});
    });
  };
  const offPower=onSharedPowerLifecycle(power=>{
    const next=observationKey(power);
    if(!active||next===scope)return;
    scope=next;retire();state.value=null;refresh();
  },{observeSuspendSerial:true,observeNotificationSequence:true,onReadyRecheck:power=>{
    if(!active||!scope||observationKey(power)!==scope)return;
    if(reading)reading.rechecked=true;
    else if(failed)refresh();
  }});
  // Native events carry no sleep stamp. Only the current read may publish.
  const offRuntime=on('input.shortcutRuntime',()=>{retire();state.value=null;refresh();});
  return ()=>{active=false;scope=undefined;retire();offRuntime();offPower();};
}
function retainRuntime():()=>void {
  if(++owners===1)stop=observeRuntime();
  let retained=true;
  return ()=>{
    if(!retained)return;retained=false;if(--owners)return;
    stop?.();stop=undefined;state.value=null;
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
