<script setup lang="ts">
import { computed, inject, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue';
import Dropdown from './Dropdown.vue';
import Slider from './Slider.vue';
import InlineIcon from './InlineIcon.vue';
import { desktopMouseProfile, DesktopMouseProfileConflict, mouseActions, mouseArrowRepeat, mouseButtons, mousePresetNames, mouseSticks, writeDesktopMouseProfile, type DesktopMouseProfile, type DesktopMouseProfileState } from '@/bridge/desktopMouseProfile';
import { captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, feedbackOnChange, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { focusGamepadElement } from '@/gamepad/focus';
import { gamepadTargetInCurrentLayer, isControlAvailable, openGamepadDropdown, topGamepadModal } from '@/gamepad/controlScope';
import { windowApi } from '@/bridge/api';
import { isNativeRuntime } from '@/bridge/ipc';
import { controllerEditorBackgroundHoldKey } from '@/bridge/backgroundPolicy';
import { isUiVisible, onUiVisibilityChange } from '@/bridge/uiLifecycle';
import { captureSharedPowerPublicationPermit, getSharedPowerLifecycle, onSharedPowerLifecycle, sharedPowerOperationKey, type SharedPowerLifecycleSnapshot } from '@/bridge/powerLifecycleState';

const props = defineProps<{ disabled?: boolean }>();
const state = shallowRef<DesktopMouseProfileState>();
const current = computed(()=>state.value?.profile);
const draft = ref<DesktopMouseProfile>();
let draftBase: DesktopMouseProfileState | undefined;
const destination = ref(0);
const busy = ref(false);
const error = ref('');
const profileRoot = ref<HTMLElement>();
const editButton = ref<HTMLElement>();
const cancelButton = ref<HTMLElement>();
const dialog = ref<HTMLElement>();
const feedback = createPopupKeyFeedback();
const layer = ref<0|1>(0);
const layerSwitchAction=22;
const alternateActions=mouseActions.filter(action=>action.value!==layerSwitchAction);
const lockedSwitchOption=[{value:layerSwitchAction,label:'切层键'}];
type SliderField = 'speed'|'deadzone';
type SliderDraft = {field:SliderField; input:HTMLInputElement; panel:HTMLElement; profile:DesktopMouseProfile; power:string; value:number};
const sliderDraft = shallowRef<SliderDraft>();
const ranges = [{field:'speed',label:'指针速度',min:25,max:250},{field:'deadzone',label:'摇杆死区',min:12,max:45}] as const;
let stopSliderVisibility: (() => void) | undefined;
const clone = (p:DesktopMouseProfile) => ({...p,buttons:[...p.buttons],alternate:[...p.alternate]});
function sameProfile(expected:DesktopMouseProfile,actual:DesktopMouseProfile|undefined){
  return !!actual && (['version','preset','left','right','speed','deadzone','arrowRepeat'] as const).every(key=>expected[key]===actual[key]) &&
    (['buttons','alternate'] as const).every(key=>Array.isArray(actual[key])&&expected[key].length===actual[key].length&&
      expected[key].every((action,index)=>action===actual[key][index]));
}
const options = mousePresetNames.map((label,value)=>({label,value}));
function profileAt(base:DesktopMouseProfileState|undefined,id:number){
  return id<2?base?.presets[id]:base?.custom[id-2];
}
const originalTemplate = computed(()=>draft.value && draft.value.preset<2 && sameProfile(draft.value,profileAt(state.value,draft.value.preset)));
const destinations = computed(()=>options.filter(option=>option.value>=2 || (originalTemplate.value && option.value===draft.value?.preset)));
const saveTarget = computed(()=>destinations.value.some(option=>option.value===destination.value)?destination.value:
  (draftBase?.profile.preset===3?3:2));
const asset = (name:string) => `/desktop-mouse-glyphs/${name}.png`;
const left = [4,6,8], right = [5,7,9];
const groups = [{name:'左摇杆',stick:'left',glyph:'shared_lstick',buttons:[10]},
  {name:'十字键',buttons:[12,13,14,15]}, {name:'右摇杆',stick:'right',glyph:'shared_rstick',buttons:[11]},
  {name:'正面按键',buttons:[0,1,2,3]}] as const;
let alive=true;
let active=false;
let scope:string|undefined;
let scopePublication:number|undefined;
const powerReadRequest=ref(0);
let operation:AbortController|undefined;
let profileRead:{confirmed:boolean;canRetry:boolean}|undefined;
let stopPower:(()=>void)|undefined;
const powerKey=(state:SharedPowerLifecycleSnapshot|null=getSharedPowerLifecycle())=>
  !isNativeRuntime?'browser':state?.scopeReadbackPending?undefined:sharedPowerOperationKey(state);
const scopeCurrent=()=>{
  const power=getSharedPowerLifecycle();
  return alive&&active&&scope!==undefined&&scope===powerKey(power)&&
    (!isNativeRuntime||scopePublication===power?.publicationRevision);
};
const operationCurrent=(task:AbortController)=>operation===task&&scopeCurrent();
const acquireBackgroundHold = inject(controllerEditorBackgroundHoldKey, null);
let releaseBackgroundHold: (() => void) | undefined;
const widthOwner = `desktop-mouse-editor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const ownsMainWindow = isNativeRuntime && !/[?&]__ymccChild=\d+/.test(window.location.hash);
let widthRequests: Promise<void> = Promise.resolve();
let widthSession = false;
function reconcileWidth() {
  if (!ownsMainWindow) return;
  const opened = alive ? draft.value : undefined;
  const permit = opened ? captureSharedPowerPublicationPermit() : null;
  widthRequests = widthRequests.then(async () => {
    if (!opened) {
      if (!widthSession) return;
      widthSession = false;
      await windowApi.controllerEditorWidth(widthOwner, false);
      return;
    }
    if (!alive || draft.value !== opened || widthSession || !permit?.current()) return;
    const receipt = await windowApi.controllerEditorWidth(widthOwner, true, 2, permit);
    widthSession = receipt.ok;
  }).catch(() => undefined);
}
async function refresh(canRetry=true){
  if(!scopeCurrent()||operation)return;
  const task=operation=new AbortController();
  const read=profileRead={confirmed:false,canRetry};
  let retry=false;
  busy.value=true;
  try {
    const reply=await desktopMouseProfile(task.signal);
    if(!operationCurrent(task))return;
    state.value=reply;
    error.value='';
  }
  catch(e){
    if(operationCurrent(task)){
      retry=read.confirmed;
      if(!retry)error.value=(e as Error).message;
    }
  }
  finally{
    if(profileRead===read)profileRead=undefined;
    if(operation===task){
      operation=undefined;
      if(scopeCurrent()){
        if(retry)void refresh(false);
        else busy.value=false;
      }
    }
  }
}
async function save(profile:DesktopMouseProfile,expected:DesktopMouseProfileState){
  if(props.disabled||busy.value||!scopeCurrent())return false;
  const task=operation=new AbortController();
  busy.value=true;error.value='';
  try {
    const reply=await writeDesktopMouseProfile(profile,expected,task.signal);
    if(!operationCurrent(task))return false;
    if(!sameProfile(profile,reply.profile)||!reply.custom.every((p,i)=>sameProfile(p,i+2===profile.preset?profile:expected.custom[i])))
      throw Error('鼠标配置回读与本次保存不一致');
    state.value=reply;
    return true;
  }
  catch(e){
    if(operationCurrent(task)){
      if(e instanceof DesktopMouseProfileConflict){state.value=e.state;if(draft.value)close();}
      error.value=(e as Error).message;
    }
    return false;
  }
  finally{if(operation===task){operation=undefined;if(scopeCurrent())busy.value=false;}}
}
async function preset(value:string|number,accepted:()=>void){
  const key=scope;
  const expected=state.value,p=profileAt(expected,Number(value));
  if(!p||!expected||sameProfile(p,expected.profile)||!await save(clone(p),expected)||props.disabled||key!==scope||!scopeCurrent())return;
  const root=profileRoot.value;
  if(!root?.isConnected)return;
  const modal=topGamepadModal(document);
  if(!modal||modal.contains(root))accepted();
}
function ownsAction(target:EventTarget|null|undefined):target is HTMLElement {
  return target instanceof HTMLElement&&isControlAvailable(target)&&gamepadTargetInCurrentLayer(target);
}
function open(event:MouseEvent){
  if(!state.value||draft.value||props.disabled||busy.value||!scopeCurrent()||!ownsAction(event.currentTarget))return;
  const origin=captureKeyFeedbackPopupActivation(event);
  draftBase=state.value;
  destination.value=draftBase.profile.preset;
  error.value='';layer.value=0;draft.value=clone(draftBase.profile);
  const opened=draft.value;
  void nextTick(()=>{
    if(!alive||draft.value!==opened)return;
    feedback.show(dialog.value??null,origin);
    if(ownsAction(cancelButton.value))focusGamepadElement(cancelButton.value);
  });
}
function selectTemplate(value:string|number){
  const p=profileAt(draftBase,Number(value));
  if(!draft.value||!p||props.disabled||busy.value||!scopeCurrent())return;
  retireSlider();
  layer.value=0;error.value='';destination.value=p.preset;Object.assign(draft.value,clone(p));
}
function close(origin:KeyFeedbackScope|null=null){
  feedback.close(origin!==null,origin);
  retireSlider();draft.value=undefined;draftBase=undefined;
  void nextTick(()=>{if(ownsAction(editButton.value))focusGamepadElement(editButton.value);});
}
function cancel(event:MouseEvent){if(!busy.value&&ownsAction(event.currentTarget))close(captureKeyFeedbackPopupActivation(event));}
function back(event:Event){
  const panel=dialog.value;
  if(!draft.value||event.defaultPrevented||!panel||!isControlAvailable(panel)||topGamepadModal(document)!==panel||openGamepadDropdown(panel))return;
  event.preventDefault();
  if(!busy.value)close(event instanceof KeyboardEvent?captureKeyFeedbackActivationPower(event):captureKeyFeedbackGamepadPower());
}
const hasAlternateLayer=computed(()=>draft.value?.buttons.includes(layerSwitchAction)??false);
function lockedLayerSwitch(index:number){return layer.value===1&&draft.value?.buttons[index]===layerSwitchAction;}
function buttonOptions(index:number){return lockedLayerSwitch(index)?lockedSwitchOption:layer.value?alternateActions:mouseActions;}
function buttonValue(index:number){return lockedLayerSwitch(index)?layerSwitchAction:draft.value?.[layer.value?'alternate':'buttons'][index]??0;}
function changeButton(index:number,value:string|number){
  if(!draft.value||props.disabled||busy.value||!scopeCurrent()||lockedLayerSwitch(index))return;
  const action=Number(value);
  if(!buttonOptions(index).some(option=>option.value===action))return;
  draft.value[layer.value?'alternate':'buttons'][index]=action;
}
function selectLayer(value:0|1,event:MouseEvent){
  if(!draft.value||busy.value||(value===1&&!hasAlternateLayer.value))return;
  feedbackOnChange(event,'InnerTabs',value,()=>layer.value,()=>{layer.value=value;});
}
async function applyDraft(event:MouseEvent){
  const opened=draft.value,expected=draftBase;
  const target=event.currentTarget;
  if(!opened||!expected||props.disabled||busy.value||!ownsAction(target))return;
  retireSlider();
  const profile={...clone(opened),preset:saveTarget.value};
  if(sameProfile(profile,expected.profile)&&
     (profile.preset<2||sameProfile(profile,profileAt(expected,profile.preset)))){close();return;}
  const origin=captureKeyFeedbackPopupActivation(event);
  if(!await save(profile,expected)||draft.value!==opened||!scopeCurrent())return;
  const panel=dialog.value;
  if(origin&&!props.disabled&&panel?.contains(target)&&ownsAction(target))
    sendKeyFeedback('DefaultOk',panel,origin);
  close();
}
function ownsSlider(input:HTMLInputElement){
  return !props.disabled&&!busy.value&&isUiVisible()&&input.isConnected&&isControlAvailable(input)&&
    dialog.value?.contains(input)&&gamepadTargetInCurrentLayer(input);
}
function cancelSlider(){
  sliderDraft.value=undefined;
  stopSliderVisibility?.();stopSliderVisibility=undefined;
}
function invalidateSlider(panel:HTMLElement,input:HTMLInputElement){
  window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated',{detail:{panel,input}}));
}
function retireSlider(){
  const edit=sliderDraft.value;
  if(!edit)return;
  cancelSlider();
  invalidateSlider(edit.panel,edit.input);
}
function beginSlider(field:SliderField,event:Event){
  const {target:input,currentTarget:panel}=event;
  if(!(input instanceof HTMLInputElement)||!(panel instanceof HTMLElement))return;
  if(sliderDraft.value?.input===input)return;
  retireSlider();
  const power=powerKey(),profile=draft.value;
  if(!power||!profile||!ownsSlider(input)){invalidateSlider(panel,input);return;}
  const edit={field,input,panel,profile,power,value:profile[field]};
  sliderDraft.value=edit;
  const stopVisibility=onUiVisibilityChange(({visible})=>{if(!visible)retireSlider();});
  if(sliderDraft.value!==edit){stopVisibility();return;}
  stopSliderVisibility=stopVisibility;
}
function sliderValue(field:SliderField){
  const edit=sliderDraft.value;
  return edit?.field===field?edit.value:draft.value![field];
}
function previewSlider(field:SliderField,value:number){
  const edit=sliderDraft.value;
  if(edit?.field===field)sliderDraft.value={...edit,value};
}
function endSlider(event:Event){
  const edit=sliderDraft.value;
  if(edit?.input!==event.target)return;
  // Slider dispatches the end event before emitting commit, including on an unchanged release.
  queueMicrotask(()=>{if(sliderDraft.value===edit)cancelSlider();});
}
function cancelSliderEvent(event:Event){
  const edit=sliderDraft.value;
  if(edit&&(edit.input===event.target||edit.panel===event.target))retireSlider();
}
function commitSlider(field:SliderField,value:number){
  const edit=sliderDraft.value;
  if(edit?.field!==field)return;
  cancelSlider();
  if(value===edit.value&&edit.profile===draft.value&&edit.power===powerKey()&&ownsSlider(edit.input))edit.profile[field]=value;
}
watch(()=>props.disabled,value=>{if(value&&draft.value)close();});
watch(()=>!!draft.value,open=>{
  if(open)releaseBackgroundHold=acquireBackgroundHold?.();
  else{releaseBackgroundHold?.();releaseBackgroundHold=undefined;}
  reconcileWidth();
},{flush:'sync'});
function retireScope(){
  operation?.abort();operation=undefined;profileRead=undefined;
  state.value=undefined;busy.value=false;error.value='';
  retireSlider();
  if(draft.value){feedback.close(false);draft.value=undefined;draftBase=undefined;}
}
function updatePower(state:SharedPowerLifecycleSnapshot|null){
  const next=powerKey(state);
  const publication=isNativeRuntime&&next?state?.publicationRevision:undefined;
  if(next===scope&&publication===scopePublication)return;
  scope=next;
  scopePublication=publication;
  retireScope();
  if(active&&scope)++powerReadRequest.value;
}
// The parent may unmount this editor on the same power publication.
watch(powerReadRequest,()=>void refresh(),{flush:'post'});
function activate(){if(!active){const power=getSharedPowerLifecycle();active=true;scope=powerKey(power);
  scopePublication=isNativeRuntime&&scope?power?.publicationRevision:undefined;void refresh();}}
onMounted(()=>{
  if(isNativeRuntime)stopPower=onSharedPowerLifecycle(updatePower,{
    observeNotificationSequence:true,observePublicationRevision:true,observeSuspendSerial:true,
    onReadyRecheck:state=>{
      if(!scopeCurrent()||current.value||powerKey(state)!==scope)return;
      if(!profileRead)++powerReadRequest.value;
      else if(profileRead.canRetry)profileRead.confirmed=true;
    },
  });
  activate();
  window.addEventListener('ipc:gamepad-back',back);
});
onActivated(activate);
onDeactivated(()=>{active=false;retireScope();});
onBeforeUnmount(()=>{
  alive=false;
  stopPower?.();operation?.abort();operation=undefined;
  retireSlider();
  feedback.close(false);
  releaseBackgroundHold?.();releaseBackgroundHold=undefined;
  reconcileWidth();
  window.removeEventListener('ipc:gamepad-back',back);
});
</script>

<template>
  <div ref="profileRoot" class="profile" data-desktop-mouse-profile>
    <span>配置</span>
    <Dropdown :model-value="current?.preset ?? -1" :options="options" aria-label="鼠标配置" :disabled="disabled || busy || !current" :commit="preset" />
    <button ref="editButton" class="profile-action control-button" type="button" :disabled="disabled || busy || !current" data-key-feedback-own-cue @click="open">编辑配置</button>
    <p v-if="error && !draft" class="error" role="alert">{{error}}</p>
  </div>
  <Teleport to="body">
    <div v-if="draft" class="editor-backdrop">
      <section ref="dialog" class="editor" role="dialog" aria-modal="true" aria-label="编辑 YMCC 鼠标配置" data-gp-modal @keydown.esc="back">
        <header class="editor-header">
          <div class="editor-bar">
            <h2>编辑 YMCC 鼠标配置</h2>
            <div class="editor-actions">
              <button ref="cancelButton" type="button" :disabled="busy" data-key-feedback-own-cue @click="cancel">取消</button>
              <button class="apply" type="button" :disabled="disabled || busy" data-key-feedback-own-cue @click="applyDraft"><InlineIcon name="check" /> 保存配置</button>
            </div>
          </div>
          <div class="profile-controls">
            <div class="profile-field"><span>预设模板</span>
              <Dropdown :model-value="draft.preset" :options="options" aria-label="预设模板" :disabled="disabled || busy" @change="selectTemplate" />
            </div>
            <div class="profile-field"><span>保存到</span>
              <Dropdown :model-value="saveTarget" :options="destinations" aria-label="保存到" :disabled="disabled || busy" @change="destination=Number($event)" />
            </div>
          </div>
          <p v-if="error" class="error" role="alert">{{error}}</p>
        </header>
        <div class="editor-body">
          <div class="mapping-controls">
            <div class="layers" role="group" aria-label="按键层">
              <button type="button" :aria-pressed="layer===0" :disabled="busy" data-key-feedback-own-cue @click="selectLayer(0,$event)">主键层</button>
              <button type="button" :aria-pressed="layer===1" :disabled="busy || !hasAlternateLayer" data-key-feedback-own-cue @click="selectLayer(1,$event)">次键层</button>
            </div>
            <div class="profile-field"><span>方向键连发</span>
              <Dropdown :model-value="draft.arrowRepeat" :options="mouseArrowRepeat" aria-label="方向键连发" :disabled="disabled || busy" @change="draft.arrowRepeat=Number($event)" />
            </div>
          </div>
          <div class="controller">
            <div class="bindings" v-for="(column,index) in [left,right]" :key="index" :class="index?'right':'left'">
              <div v-for="k in column" :key="k" class="binding"><img :src="asset(mouseButtons[k][1])" :alt="mouseButtons[k][0]" />
                <Dropdown :model-value="buttonValue(k)" :options="buttonOptions(k)" :aria-label="mouseButtons[k][0]" :disabled="busy || lockedLayerSwitch(k)" @change="changeButton(k,$event)" />
              </div>
            </div>
            <img class="outline" src="/controller-diagrams/xbox.svg" alt="Xbox 手柄示意图" />
          </div>
          <div class="groups">
            <section v-for="group in groups" :key="group.name" class="bindings">
              <h3>{{group.name}}</h3>
              <div v-if="'stick' in group" class="binding"><img :src="asset(group.glyph)" alt="" />
                <Dropdown :model-value="draft[group.stick]" :options="mouseSticks" :aria-label="group.name" :disabled="busy || !!layer" @change="draft[group.stick]=Number($event)" />
              </div>
              <div v-for="k in group.buttons" :key="k" class="binding"><img :src="asset(mouseButtons[k][1])" :alt="mouseButtons[k][0]" />
                <Dropdown :model-value="buttonValue(k)" :options="buttonOptions(k)" :aria-label="mouseButtons[k][0]" :disabled="busy || lockedLayerSwitch(k)" @change="changeButton(k,$event)" />
              </div>
            </section>
          </div>
          <div class="sliders">
            <Slider v-for="range in ranges" :key="range.field" :model-value="sliderValue(range.field)" :label="range.label" :min="range.min" :max="range.max" unit="%"
              :disabled="disabled || busy" require-edit-start data-gp-slider-draft @gp:slider-edit-start="beginSlider(range.field,$event)"
              @gp:slider-edit-cancel="cancelSliderEvent" @gp:slider-edit-end="endSlider" @update:model-value="previewSlider(range.field,$event)" @commit="commitSlider(range.field,$event)" />
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.profile{display:grid;grid-template-columns:max-content minmax(0,1fr) max-content;align-items:center;gap:7px;margin-top:8px;font-size:12px}
.profile-action{appearance:none;min-height:var(--btn-min-h);padding:var(--btn-py) var(--btn-px);border:1px solid var(--console-line,var(--border));border-radius:var(--radius-ctrl);background:var(--bg-input);color:var(--text);font:inherit;line-height:var(--btn-line-height);white-space:nowrap;cursor:pointer}
.profile-action:hover:not(:disabled){border-color:var(--accent-border);background:var(--accent-surface)}
.profile-action:disabled{opacity:.45;cursor:not-allowed}
.profile .error{grid-column:1/-1}.error{color:var(--danger);margin:0;font-size:13px;overflow-wrap:anywhere}
.editor-backdrop{position:fixed;inset:0;z-index:1040;display:grid;place-items:center;background:rgb(0 0 0/.62);padding:14px}
.editor{width:min(100%,1120px);max-height:calc(100dvh - 28px);display:flex;flex-direction:column;min-width:0;background:var(--bg-card,#181b1f);color:var(--text,#f1f1f1);border:1px solid var(--console-line,#343840);border-radius:8px;overflow:hidden}
.editor-header{flex:0 0 auto;display:grid;gap:8px;padding:9px 14px;border-block-end:1px solid var(--console-line,#343840)}
.editor-bar{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px}
.editor-actions{display:flex;gap:8px;margin-inline-start:auto;white-space:nowrap}
.profile-controls,.mapping-controls{display:grid;grid-template-columns:repeat(2,minmax(0,270px));gap:8px 14px;align-items:center}
.mapping-controls{grid-template-columns:max-content minmax(0,270px);margin-block-end:8px}
.profile-field{display:grid;grid-template-columns:max-content minmax(0,1fr);align-items:center;gap:6px;font-size:13px}
.editor h2{font-size:16px;margin:0}.editor h3{font-size:13px;margin:0;color:var(--text-dim,#bdbfc4)}
.editor button{min-height:34px;padding:5px 13px;border:1px solid var(--console-line,#343840);border-radius:6px;background:var(--bg-input,#232629);color:inherit;cursor:pointer;font:inherit;font-size:13px}
.editor button[aria-pressed=true],.editor .apply{border-color:var(--accent-border);background:var(--accent-surface);color:var(--accent)}
.editor button:disabled{opacity:.5;cursor:default}.editor-body{overflow:auto;scroll-padding:12px;padding:10px 14px;min-height:0}
.layers{display:flex;gap:6px}.controller{display:grid;grid-template-columns:minmax(115px,1fr) minmax(0,2fr) minmax(115px,1fr);grid-template-areas:'left pad right';gap:12px;align-items:center}
.controller .left{grid-area:left}.controller .right{grid-area:right}.outline{grid-area:pad;width:100%;height:clamp(125px,28vh,220px);object-fit:contain;opacity:.84}
.groups{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:8px 0 12px}
.bindings{display:grid;gap:6px;align-self:start}.controller .bindings{align-self:center}.binding{display:grid;grid-template-columns:25px minmax(0,1fr);gap:6px;align-items:center}
.binding img{width:24px;height:24px;object-fit:contain}.sliders{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media(max-width:590px){.controller{grid-template-columns:1fr 1fr;grid-template-areas:'pad pad' 'left right'}.groups,.sliders{grid-template-columns:1fr 1fr}}
@media(max-width:430px){.profile-controls,.mapping-controls{grid-template-columns:minmax(0,1fr)}}
</style>
