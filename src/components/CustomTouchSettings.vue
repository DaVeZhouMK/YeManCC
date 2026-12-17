<script setup lang="ts">
const props=withDefaults(defineProps<{virtualEnabled?:boolean}>(),{virtualEnabled:undefined});
import {computed,nextTick,onBeforeUnmount,onDeactivated,onMounted,ref,shallowRef,watch} from 'vue';
import AppIcon from './AppIcon.vue';import Toggle from './Toggle.vue';import Slider from './Slider.vue';
import ControllerOutputKeyboard from './ControllerOutputKeyboard.vue';
import {captureCustomTouchWrite,customTouchDefaults,customTouchGet,customTouchSet,customTouchEdit,type CustomTouchConfig,type CustomTouchKey,type CustomTouchState,type CustomTouchWrite} from '@/bridge/customTouch';
import {keyboardOutputKeyLabel,type KeyboardOutputKey} from '@/bridge/controllerKeyboardSequence';
import {focusGamepadElement} from '@/gamepad/focus';
import {isNativeRuntime,on} from '@/bridge/ipc';
import {captureKeyFeedbackActivationPower,captureKeyFeedbackPopupActivation,keyFeedbackNativeActivation,sendKeyFeedback,type KeyFeedbackScope} from '@/bridge/keyFeedback';
import {isControlAvailable,topGamepadModal} from '@/gamepad/controlScope';
import {isUiVisible,onUiVisibilityChange} from '@/bridge/uiLifecycle';
import {confirmSharedPowerPublication,getSharedPowerLifecycle,isUiPowerReady,onSharedPowerLifecycle,sharedPowerOperationKey} from '@/bridge/powerLifecycleState';
const root=ref<HTMLElement|null>(null),config=ref(customTouchDefaults()),stored=ref(customTouchDefaults());
const loaded=ref(false),busy=ref(false),error=ref(''),editing=ref(false);
const picker=ref<{key:CustomTouchKey;trigger:HTMLElement;isNew:boolean;permit:CustomTouchWrite}|null>(null);
const disabled=computed(()=>!loaded.value||busy.value||editing.value);
const templates=[{value:'steamdeck',label:'SD',name:'SD 按键模板'},{value:'ps5',label:'PS',name:'PS 按键模板'},{value:'xbox',label:'Xbox',name:'Xbox 按键模板'}] as const;
let alive=true,request=0;
let powerScope:string|undefined,scopeEpoch=0,loading=false,recheckLoad=false,updatedReadPending=false;
let mutationRevision=0;
let editorTicket:number|undefined;
let openFeedback:KeyFeedbackScope|null=null;
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
function accept(state:CustomTouchState){if(!alive)return;if(state.config){config.value=clone(state.config);stored.value=clone(state.config);}editing.value=!!state.editing;editorTicket=state.editing?state.editorTicket:undefined;error.value=state.ok?'':state.reason==='native-custom-touch-failed'?'触控设置已保存，窗口未能应用，请重新选择重试':state.reason||'读取自定义触控失败';loaded.value=!!state.config;}
function scopeCurrent(epoch:number){return alive&&epoch===scopeEpoch&&!!powerScope&&powerScope===scalePower();}
async function confirmTouchReceipt(permit: CustomTouchWrite): Promise<boolean> {
  if (!permit.wire) return permit.current();
  return confirmSharedPowerPublication({ wire: permit.wire, current: permit.current });
}
async function load(){
  const epoch=scopeEpoch;
  const permit=captureCustomTouchWrite();
  if(loading||!permit||!scopeCurrent(epoch))return;
  const ticket=++request,mutation=mutationRevision;
  loading=true;
  updatedReadPending=false;
  let failed=false;
  try{
    const state=await customTouchGet(permit);
    if(scopeCurrent(epoch)&&ticket===request&&permit.current()&&mutation===mutationRevision&&!updatedReadPending){
      const confirmed = await confirmTouchReceipt(permit);
      if (scopeCurrent(epoch) && ticket === request && permit.current() && mutation === mutationRevision && !updatedReadPending) {
        if (confirmed && state.reason !== 'custom-touch-power-superseded') accept(state);
        failed = !confirmed || !state.config;
      }
    }
  }catch{
    if(scopeCurrent(epoch)&&ticket===request&&permit.current()&&mutation===mutationRevision&&!updatedReadPending){failed=true;error.value='读取自定义触控失败，请重新进入页面';}
  }finally{
    if(scopeCurrent(epoch)&&ticket===request){
      loading=false;
      const retry=!permit.current()||(failed&&recheckLoad)||(updatedReadPending&&!busy.value);
      recheckLoad=false;
      if(retry)void load();
    }
  }
}
function finishMutation(epoch:number){
  if(!scopeCurrent(epoch))return;
  busy.value=false;
  if(updatedReadPending)void load();
}
async function update(patch:Partial<CustomTouchConfig>,permit=captureCustomTouchWrite()){
  const epoch=scopeEpoch;
  const current=()=>scopeCurrent(epoch)&&permit?.current()===true;
  if(!permit||!current()||disabled.value)return;
  ++mutationRevision;
  busy.value=true;error.value='';
  try{
    const expected=clone(stored.value);
    const state=await customTouchSet({...expected,...clone(patch)},expected,permit);
    if(!current() || !await confirmTouchReceipt(permit) || !current() || state.reason==='custom-touch-power-superseded'){
      if(scopeCurrent(epoch)&&!permit.current())void load();
      return;
    }
    if(state.settingsSaved){
      accept(state);
      return {...state,current};
    }
    const message=state.reason==='custom-touch-settings-conflict'?'配置已变化，已重新读取；请再次选择':'设置未保存';
    await load();
    if(current())error.value=message;
  }catch{
    if(current()){config.value=clone(stored.value);error.value='设置未保存，请重试';}
    else if(scopeCurrent(epoch)&&!permit.current())void load();
  }finally{finishMutation(epoch);}
}
async function commitSwitch(field:'enabled'|'gamepad',value:boolean,accepted:()=>void){
  if(stored.value[field]===value)return;
  const state=await update({[field]:value});
  if(state?.current()&&state.settingsSaved&&state.ok&&state.config?.[field]===value&&stored.value[field]===value&&!editing.value&&!error.value)accepted();
}
function ownsFeedback(target: HTMLElement|null): target is HTMLElement {
  if(!target?.isConnected||!root.value?.contains(target)||!isUiVisible()||!isControlAvailable(target))return false;
  const modal=topGamepadModal(document);
  return !modal||modal.contains(target);
}
type ScaleField='buttonScale'|'stickScale';
type ScaleDraft={field:ScaleField;input:HTMLInputElement;panel:HTMLElement;from:number;value:number;permit:CustomTouchWrite};
const scaleDraft=shallowRef<ScaleDraft>();
let stopScalePower:(()=>void)|undefined;
let stopScaleVisibility:(()=>void)|undefined;
function scalePower(power=getSharedPowerLifecycle()){
  if(!power&&!isNativeRuntime)return 'browser';
  return isUiPowerReady(power)?sharedPowerOperationKey(power):undefined;
}
function scaleAvailable(field:ScaleField){return !disabled.value&&(field==='buttonScale'||stored.value.gamepad);}
function cancelScale(){
  scaleDraft.value=undefined;
  stopScaleVisibility?.();stopScaleVisibility=undefined;
  stopScalePower?.();stopScalePower=undefined;
}
function cancelScaleEvent(event:Event){
  const draft=scaleDraft.value;
  if(draft&&(draft.input===event.target||draft.panel===event.target))cancelScale();
}
function retireScale(){
  const draft=scaleDraft.value;
  if(!draft)return;
  cancelScale();
  window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated',{detail:{panel:draft.panel,input:draft.input}}));
}
function beginScale(field:ScaleField,event:Event){
  const {target:input,currentTarget:panel}=event;
  const permit=captureCustomTouchWrite();
  if(!permit||!scaleAvailable(field)||!(input instanceof HTMLInputElement)||!(panel instanceof HTMLElement)||!ownsFeedback(input))return;
  if(scaleDraft.value?.input===input)return;
  retireScale();
  const from=stored.value[field];
  const draft={field,input,panel,from,value:from,permit};
  scaleDraft.value=draft;
  const stopVisibility=onUiVisibilityChange(({visible})=>{if(!visible)retireScale();});
  if(scaleDraft.value!==draft){stopVisibility();return;}
  stopScaleVisibility=stopVisibility;
  if(!isNativeRuntime)return;
  const stopPower=onSharedPowerLifecycle(()=>{
    if(scaleDraft.value&&!scaleDraft.value.permit.current())retireScale();
  },{observeNotificationSequence:true,observeSuspendSerial:true});
  if(scaleDraft.value===draft)stopScalePower=stopPower;
  else stopPower();
}
function endScale(event:Event){
  const draft=scaleDraft.value;
  if(draft?.input!==event.target)return;
  // Slider emits edit end before commit, including releases without a change.
  queueMicrotask(()=>{if(scaleDraft.value===draft)cancelScale();});
}
function scaleValue(field:ScaleField){
  const draft=scaleDraft.value;
  return draft?.field===field?draft.value:stored.value[field];
}
function previewScale(field:ScaleField,value:number){
  const draft=scaleDraft.value;
  if(draft?.field===field)scaleDraft.value={...draft,value};
}
function commitScale(field:ScaleField,value:number){
  const draft=scaleDraft.value;
  if(draft?.field!==field)return;
  cancelScale();
  if(value!==draft.value||value===draft.from||stored.value[field]!==draft.from||!draft.permit.current()||
     !scaleAvailable(field)||!ownsFeedback(draft.input))return;
  void update({[field]:value},draft.permit);
}
watch([stored,disabled],()=>{
  const draft=scaleDraft.value;
  if(draft&&(!scaleAvailable(draft.field)||stored.value[draft.field]!==draft.from))retireScale();
},{flush:'sync'});
async function confirmSaved(state: Awaited<ReturnType<typeof update>>, matches: (value:CustomTouchConfig)=>boolean,
    target: HTMLElement|null, origin: KeyFeedbackScope|null){
  if(!origin||state?.scope!=='global'||state.settingsSaved!==true||state.ok!==true||!state.config||!matches(state.config))return;
  await nextTick();
  if(state.current()&&!disabled.value&&!error.value&&matches(stored.value)&&ownsFeedback(target))sendKeyFeedback('DefaultOk',target,origin);
}
async function commitTemplate(template:CustomTouchConfig['template'],event:MouseEvent){
  const target=event.currentTarget as HTMLButtonElement;
  if(!ownsFeedback(target)||stored.value.template===template)return;
  const origin=captureKeyFeedbackActivationPower(event);
  await confirmSaved(await update({template}),config=>config.template===template,target,origin);
}
function openPicker(key:CustomTouchKey,event:MouseEvent,isNew:boolean){
  const trigger=event.currentTarget as HTMLElement;
  if(disabled.value||!config.value.enabled||!ownsFeedback(trigger))return;
  const permit=captureCustomTouchWrite();if(!permit)return;
  openFeedback=captureKeyFeedbackPopupActivation(event);
  picker.value={key,trigger,isNew,permit};
}
function add(event:MouseEvent){openPicker({id:'key-'+crypto.randomUUID(),label:'Ins',keys:[{actionId:'keyboard.rightFunction',code:'Insert'}]},event,true);}
function edit(key:CustomTouchKey,event:MouseEvent){openPicker(clone(key),event,false);}
const addButton=()=>root.value?.querySelector<HTMLElement>('[data-add-touch-key]')??null;
function sameKeys(a:KeyboardOutputKey[],b:KeyboardOutputKey[]){return a.length===b.length&&a.every((key,i)=>key.actionId===b[i].actionId&&key.code===b[i].code);}
async function chooseKeys(keys:KeyboardOutputKey[],origin:KeyFeedbackScope|null){
  const pending=picker.value;
  if(!pending||disabled.value||!config.value.enabled||!isUiVisible())return;
  picker.value=null;
  const rows=clone(stored.value.keys), index=rows.findIndex(key=>key.id===pending.key.id);
  if(pending.isNew ? index>=0 : index<0||!sameKeys(rows[index].keys,pending.key.keys)||sameKeys(rows[index].keys,keys))return;
  const value:CustomTouchKey={id:pending.key.id,label:keys.map(key=>key.code==='Insert'?'Ins':keyboardOutputKeyLabel(key)).join(' + '),keys:clone(keys)};
  if(index<0)rows.push(value);else rows[index]=value;
  await confirmSaved(await update({keys:rows},pending.permit),config=>config.keys.some(row=>row.id===value.id&&row.label===value.label&&sameKeys(row.keys,value.keys)),pending.trigger,origin);
}
async function remove(id:string,event:MouseEvent){
  const target=event.currentTarget as HTMLButtonElement;
  if(!ownsFeedback(target)||!stored.value.keys.some(key=>key.id===id))return;
  const origin=captureKeyFeedbackActivationPower(event);
  const positions=clone(stored.value.positions);
  for(const group of Object.values(positions))delete group[id];
  const add=addButton();
  const result=await update({keys:stored.value.keys.filter(key=>key.id!==id),positions});
  await confirmSaved(result,config=>!config.keys.some(key=>key.id===id)&&
    Object.values(config.positions).every(group=>!Object.prototype.hasOwnProperty.call(group,id)),add,origin);
  await nextTick();
  if(alive&&!target.isConnected&&document.activeElement===document.body&&ownsFeedback(add))focusGamepadElement(add);
}
async function resetPositions(event:MouseEvent){
  const target=event.currentTarget as HTMLButtonElement;
  if(!ownsFeedback(target)||!Object.values(stored.value.positions).some(group=>Object.keys(group).length))return;
  const origin=captureKeyFeedbackActivationPower(event);
  await confirmSaved(await update({positions:{}}),config=>Object.keys(config.positions).length===0,target,origin);
}
async function adjust(event: MouseEvent) {
  const epoch = scopeEpoch, permit = captureCustomTouchWrite();
  if (!permit || !scopeCurrent(epoch) || disabled.value || !ownsFeedback(event.currentTarget as HTMLElement)) return;
  const current = () => scopeCurrent(epoch) && permit.current();
  const activation = keyFeedbackNativeActivation(event);
  ++mutationRevision;
  busy.value = true;
  error.value = '';
  let state: CustomTouchState | undefined;
  let accepted = false;
  try {
    state = await customTouchEdit('begin', activation, permit);
    if (!current() || !await confirmTouchReceipt(permit) || !current() || state.reason === 'custom-touch-power-superseded') return;
    if (!state.ok) error.value = '无法进入位置调整，请重试';
    else { accept(state); accepted = true; }
  } catch {
    if (current()) error.value = '无法进入位置调整，请重试';
  } finally {
    if (!accepted && state?.editing && state.editorTicket !== undefined) {
      await customTouchEdit('cancel', undefined, undefined, state.editorTicket).catch(() => undefined);
      if (scopeCurrent(scopeEpoch)) {
        updatedReadPending = true;
        if (!busy.value) void load();
      }
    }
    finishMutation(epoch);
    if (scopeCurrent(epoch) && !permit.current()) void load();
  }
}
let unsubscribe:(()=>void)|undefined,stopPagePower:(()=>void)|undefined;
onMounted(()=>{
  powerScope=scalePower();
  unsubscribe=on<CustomTouchState>('customTouch.updated',state=>{
    const wire=captureCustomTouchWrite()?.wire;
    const current=!isNativeRuntime||(wire&&state?.powerPublicationRevision===wire.powerPublicationRevision&&
      state.powerScope?.length===3&&wire.powerScope.every((value,index)=>value===state.powerScope?.[index]));
    if(!current||!scopeCurrent(scopeEpoch)||state?.scope!=='global')return;
    if (isNativeRuntime) {
      // Native can queue this event before the next power publication reaches this view.
      updatedReadPending = true;
      if (!busy.value) void load();
      return;
    }
    accept(state);
  });
  if(isNativeRuntime)stopPagePower=onSharedPowerLifecycle(state=>{
    const next=scalePower(state);
    if(next===powerScope)return;
    powerScope=next;++scopeEpoch;
    loading=recheckLoad=updatedReadPending=busy.value=loaded.value=editing.value=false;
    picker.value=null;openFeedback=null;retireScale();
    if(next)void load();
  },{observeNotificationSequence:true,observeSuspendSerial:true,onReadyRecheck:state=>{
    if(scalePower(state)!==powerScope||!scopeCurrent(scopeEpoch)||loaded.value)return;
    if(loading)recheckLoad=true;
    else void load();
  }});
  void load();
});
onDeactivated(retireScale);
onBeforeUnmount(()=>{const cancel=editing.value,ticket=editorTicket;alive=false;++request;retireScale();stopPagePower?.();unsubscribe?.();if(cancel)void customTouchEdit('cancel',undefined,undefined,ticket).catch(()=>{});});
</script>
<template>
  <div ref="root" class="custom-touch-content" aria-label="全局自定义触控" data-gp-spatial="nearest">
    <section class="card custom-key-card">
      <div class="custom-card-head"><h3><AppIcon name="keyboard"/>自定义触摸按键</h3><button type="button" class="btn" data-add-touch-key :disabled="disabled||!config.enabled" aria-label="添加触摸按键" data-key-feedback-own-cue @click="add">＋</button><Toggle :model-value="config.enabled" :disabled="disabled" aria-label="自定义触摸按键" :commit="(value,accepted)=>commitSwitch('enabled',value,accepted)"/></div>
      <p class="muted custom-default-anchor">默认显示在【Y】呼出键近侧</p>
      <div class="custom-key-list"><div v-for="(key,index) in config.keys" :key="key.id" class="custom-key-row"><span>按键 {{index+1}}</span><button type="button" class="btn custom-key-pick" :data-touch-key="key.id" :disabled="disabled||!config.enabled" data-key-feedback-own-cue @click="edit(key,$event)"><span>{{key.label}}</span><AppIcon name="keyboard"/></button><button type="button" class="btn custom-key-remove" :disabled="disabled||!config.enabled" :aria-label="'删除按键 '+(index+1)" data-key-feedback-own-cue @click="remove(key.id,$event)">×</button></div></div>
    </section>
    <section class="card custom-gamepad-card"><Toggle :model-value="config.gamepad" :disabled="disabled" label="触摸手柄按键" :commit="(value,accepted)=>commitSwitch('gamepad',value,accepted)">
      <template #before-switch>
        <span v-if="!props.virtualEnabled" class="custom-pad-hint" role="status">{{props.virtualEnabled===false?'未启用虚拟手柄':'虚拟手柄状态待确认'}}</span>
      </template>
    </Toggle><div class="custom-template-row"><span id="custom-touch-template-label">按键模板</span><div class="custom-template-tabs" role="group" aria-labelledby="custom-touch-template-label"><button v-for="option in templates" :key="option.value" type="button" :disabled="disabled" :aria-label="option.name" :aria-pressed="config.template===option.value" :data-touch-template="option.value" data-key-feedback-own-cue @click="commitTemplate(option.value,$event)">{{option.label}}</button></div></div>
      <div class="custom-size-sliders" @gp:slider-edit-end="endScale">
        <Slider :model-value="scaleValue('buttonScale')" require-edit-start data-gp-slider-draft label="按键大小" :min="50" :max="150" :step="5" :accelerate="false" unit="%" :disabled="!scaleAvailable('buttonScale')"
          @gp:slider-edit-start="beginScale('buttonScale',$event)" @gp:slider-edit-cancel="cancelScaleEvent" @update:model-value="previewScale('buttonScale',$event)" @commit="commitScale('buttonScale',$event)"/>
        <Slider :model-value="scaleValue('stickScale')" require-edit-start data-gp-slider-draft label="左右摇杆大小" :min="50" :max="150" :step="5" :accelerate="false" unit="%" :disabled="!scaleAvailable('stickScale')"
          @gp:slider-edit-start="beginScale('stickScale',$event)" @gp:slider-edit-cancel="cancelScaleEvent" @update:model-value="previewScale('stickScale',$event)" @commit="commitScale('stickScale',$event)"/>
      </div>
    </section>
    <section class="card custom-layout-card"><div class="custom-layout-actions"><button type="button" class="btn custom-layout-open" :disabled="disabled" data-key-feedback-own-cue @click="adjust">调整触控位置</button><button type="button" class="btn" data-reset-layout :disabled="disabled" data-key-feedback-own-cue @click="resetPositions">重置默认位置</button></div></section>
    <p v-if="error" class="custom-touch-error" role="alert">{{error}}</p>
    <ControllerOutputKeyboard v-if="picker" :action-id="picker.key.keys[0].actionId" :code="picker.key.keys[0].code" :initial-keys="picker.key.keys" :open-feedback="openFeedback" :commit-selection="chooseKeys" @close="picker=null"/>
  </div>
</template>
<style scoped>
.custom-pad-hint{font-size:12px;color:var(--warning,#e5a438)}
.custom-touch-content{display:grid;gap:8px;min-width:0}.custom-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px}.custom-card-head h3{display:flex;align-items:center;gap:6px;margin:0!important;border:0!important;padding:0!important}.custom-key-list{display:grid;grid-template-columns:1fr 1fr;gap:8px}.custom-key-row{display:flex;align-items:center;gap:6px;min-width:0}.custom-key-row>span{font-size:12px;color:var(--text-dim);white-space:nowrap}.custom-key-pick{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;flex:1;text-align:left}.custom-key-pick>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.custom-key-pick .app-icon{font-size:14px;color:var(--text-dim)}.custom-key-remove{min-width:28px;padding:4px!important;width:28px;color:var(--text-dim)}.custom-default-anchor{margin:0 0 2px;font-size:12px}.custom-template-row{display:grid;grid-template-columns:70px 1fr;align-items:center;gap:10px;margin:3px 0 0;font-size:13px}.custom-template-row>span{color:var(--text-dim)}.custom-template-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;min-width:0}.custom-template-tabs button{display:flex;align-items:center;justify-content:center;min-height:34px;min-width:0;padding:6px 5px;border:1px solid var(--touch-mouse-line);border-radius:7px;background:var(--console-surface-alt);color:var(--text-dim);font:inherit;font-size:13px;font-weight:600;white-space:nowrap}.custom-template-tabs button[aria-pressed=true]{color:var(--accent);background:var(--accent-surface);border-color:var(--accent)}.custom-template-tabs button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.custom-layout-actions{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}.custom-layout-actions>button{min-width:0;width:100%;box-sizing:border-box;white-space:nowrap}.custom-layout-open{color:var(--accent)!important}.custom-size-sliders{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:6px}.custom-size-sliders :deep(.slider){padding:2px 0}.custom-size-sliders :deep(.slider-head){margin-bottom:3px}.custom-size-sliders :deep(.slider-track-wrap){height:18px}.custom-gamepad-card :deep(.toggle-row){min-height:32px;padding:0!important}.custom-touch-error{margin:0;color:var(--danger,#f87171);font-size:12px}
</style>
