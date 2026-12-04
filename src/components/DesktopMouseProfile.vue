<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Dropdown from './Dropdown.vue';
import Slider from './Slider.vue';
import InlineIcon from './InlineIcon.vue';
import { desktopMouseProfile, mouseActions, mouseButtons, mousePresetNames, mouseSticks, type DesktopMouseProfile } from '@/bridge/desktopMouseProfile';
import { captureKeyFeedbackAction, captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, feedbackOnChange, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { focusGamepadElement } from '@/gamepad/focus';
import { isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import { windowApi } from '@/bridge/api';
import { isNativeRuntime } from '@/bridge/ipc';
import { controllerEditorBackgroundHoldKey } from '@/bridge/backgroundPolicy';

const props = defineProps<{ disabled?: boolean }>();
const current = ref<DesktopMouseProfile>();
const presets = ref<DesktopMouseProfile[]>([]);
const draft = ref<DesktopMouseProfile>();
const busy = ref(false);
const error = ref('');
const profileRoot = ref<HTMLElement>();
const editButton = ref<HTMLElement>();
const cancelButton = ref<HTMLElement>();
const dialog = ref<HTMLElement>();
const feedback = createPopupKeyFeedback();
const layer = ref<0|1>(0);
let sliderDraft: {key:'speed'|'deadzone'; value:number}|undefined;
const clone = (p:DesktopMouseProfile) => ({...p,buttons:[...p.buttons],alternate:[...p.alternate]});
function sameProfile(expected:DesktopMouseProfile,actual:DesktopMouseProfile|undefined){
  return !!actual && (['version','preset','left','right','speed','deadzone'] as const).every(key=>expected[key]===actual[key]) &&
    (['buttons','alternate'] as const).every(key=>Array.isArray(actual[key])&&expected[key].length===actual[key].length&&
      expected[key].every((action,index)=>action===actual[key][index]));
}
const options = computed(() => mousePresetNames.slice(0,current.value?.preset===2?3:2).map((label,value)=>({label,value})));
const asset = (name:string) => `/desktop-mouse-glyphs/${name}.png`;
const left = [4,6,8], right = [5,7,9];
const groups = [{name:'左摇杆',stick:'left',glyph:'shared_lstick',buttons:[10]},
  {name:'十字键',buttons:[12,13,14,15]}, {name:'右摇杆',stick:'right',glyph:'shared_rstick',buttons:[11]},
  {name:'正面按键',buttons:[0,1,2,3]}] as const;
let alive=true;
const acquireBackgroundHold = inject(controllerEditorBackgroundHoldKey, null);
let releaseBackgroundHold: (() => void) | undefined;
const widthOwner = `desktop-mouse-editor-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const ownsMainWindow = isNativeRuntime && !/[?&]__ymccChild=\d+/.test(window.location.hash);
let widthRequests: Promise<void> = Promise.resolve();
let widthSession = false;
function reconcileWidth() {
  if (!ownsMainWindow) return;
  widthRequests = widthRequests.then(async () => {
    const wanted = alive && !!draft.value;
    if (wanted === widthSession) return;
    if (!wanted) {
      widthSession = false;
      await windowApi.controllerEditorWidth(widthOwner, false);
      return;
    }
    // Retire even a timed-out request: the original message may already have reached Native.
    widthSession = true;
    const receipt = await windowApi.controllerEditorWidth(widthOwner, true, 2);
    widthSession = receipt.ok;
  }).catch(() => undefined);
}
async function refresh(confirm?:()=>void){
  if(!alive||busy.value)return;
  busy.value=true;
  try {
    const reply=await desktopMouseProfile();
    if(!alive)return;
    current.value=reply.profile;presets.value=reply.presets;
    // Complete in the same tick as the state update, before Vue removes the retry button.
    if(!props.disabled)confirm?.();
    error.value='';
  }
  catch(e){if(alive)error.value=(e as Error).message;}
  finally{if(alive)busy.value=false;}
}
function retry(event:MouseEvent){
  if(props.disabled||busy.value||current.value)return;
  void refresh(captureKeyFeedbackAction(event));
}
async function save(profile:DesktopMouseProfile){
  if(props.disabled||busy.value||!alive)return false;
  busy.value=true;error.value='';
  try {
    const reply=await desktopMouseProfile(profile);
    if(!sameProfile(profile,reply.profile))throw Error('鼠标配置回读与本次保存不一致');
    if(!alive)return false;
    current.value=reply.profile;
    return true;
  }
  catch(e){if(alive)error.value=(e as Error).message;return false;}
  finally{if(alive)busy.value=false;}
}
async function preset(value:string|number,accepted:()=>void){
  const p=presets.value[Number(value)];
  if(!p||p.preset===current.value?.preset||!await save(clone(p))||props.disabled)return;
  const root=profileRoot.value;
  if(!root?.isConnected)return;
  const modal=topGamepadModal(document);
  if(!modal||modal.contains(root))accepted();
}
function open(event:MouseEvent){
  if(!current.value||draft.value||props.disabled||busy.value)return;
  const origin=captureKeyFeedbackPopupActivation(event);
  error.value='';layer.value=0;draft.value=clone(current.value);
  const opened=draft.value;
  void nextTick(()=>{
    if(!alive||draft.value!==opened)return;
    feedback.show(dialog.value??null,origin);
    focusGamepadElement(cancelButton.value);
  });
}
function close(origin:KeyFeedbackScope|null=null){
  feedback.close(origin!==null,origin);
  draft.value=undefined;sliderDraft=undefined;
  void nextTick(()=>focusGamepadElement(editButton.value));
}
function cancel(event:MouseEvent){if(!busy.value)close(captureKeyFeedbackPopupActivation(event));}
function back(event:Event){
  if(!draft.value||event.defaultPrevented||!dialog.value?.getClientRects().length||document.querySelector('.dd-open'))return;
  event.preventDefault();
  if(!busy.value)close(event instanceof KeyboardEvent?captureKeyFeedbackActivationPower(event):captureKeyFeedbackGamepadPower());
}
function buttonValue(index:number){return draft.value?.[layer.value?'alternate':'buttons'][index]??0;}
function changeButton(index:number,value:string|number){if(draft.value)draft.value[layer.value?'alternate':'buttons'][index]=Number(value);}
function selectLayer(value:0|1,event:MouseEvent){
  if(!draft.value||busy.value||(value===1&&!draft.value.buttons.includes(22)))return;
  feedbackOnChange(event,'InnerTabs',value,()=>layer.value,()=>{layer.value=value;});
}
async function applyDraft(event:MouseEvent){
  const opened=draft.value;
  if(!opened||props.disabled||busy.value)return;
  const profile={...clone(opened),preset:2};
  if(sameProfile(profile,current.value)){close();return;}
  const origin=captureKeyFeedbackPopupActivation(event);
  if(!await save(profile)||draft.value!==opened)return;
  const panel=dialog.value;
  if(origin&&!props.disabled&&panel?.isConnected&&isControlAvailable(panel)&&topGamepadModal(document)===panel)
    sendKeyFeedback('DefaultOk',panel,origin);
  close();
}
function beginSlider(key:'speed'|'deadzone'){if(draft.value)sliderDraft={key,value:draft.value[key]};}
function cancelSlider(){if(sliderDraft&&draft.value)draft.value[sliderDraft.key]=sliderDraft.value;sliderDraft=undefined;}
watch(()=>props.disabled,value=>{if(value&&draft.value&&!busy.value)close();});
watch(()=>!!draft.value,open=>{
  if(open)releaseBackgroundHold=acquireBackgroundHold?.();
  else{releaseBackgroundHold?.();releaseBackgroundHold=undefined;}
  reconcileWidth();
},{flush:'sync'});
onMounted(()=>{void refresh();window.addEventListener('ipc:gamepad-back',back);});
onBeforeUnmount(()=>{
  alive=false;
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
    <p v-if="error && !draft" class="error" role="alert">{{error}} <button v-if="!current" class="profile-action control-button" type="button" :disabled="disabled || busy" data-key-feedback-own-cue @click="retry">重试</button></p>
  </div>
  <Teleport to="body">
    <div v-if="draft" class="editor-backdrop">
      <section ref="dialog" class="editor" role="dialog" aria-modal="true" aria-label="编辑 YMCC 鼠标配置" data-gp-modal @keydown.esc="back">
        <header class="editor-bar"><h2>编辑 YMCC 鼠标配置</h2><button ref="cancelButton" type="button" :disabled="busy" data-key-feedback-own-cue @click="cancel">返回</button></header>
        <div class="editor-body">
          <div class="layers" role="group" aria-label="按键层">
            <button type="button" :aria-pressed="layer===0" :disabled="busy" data-key-feedback-own-cue @click="selectLayer(0,$event)">主键层</button>
            <button type="button" :aria-pressed="layer===1" :disabled="busy || !draft.buttons.includes(22)" data-key-feedback-own-cue @click="selectLayer(1,$event)">次键层</button>
          </div>
          <div class="controller">
            <div class="bindings" v-for="(column,index) in [left,right]" :key="index" :class="index?'right':'left'">
              <div v-for="k in column" :key="k" class="binding"><img :src="asset(mouseButtons[k][1])" :alt="mouseButtons[k][0]" />
                <Dropdown :model-value="buttonValue(k)" :options="layer?mouseActions.slice(0,-1):mouseActions" :aria-label="mouseButtons[k][0]" :disabled="busy || !!(layer && draft.buttons[k]===22)" @change="changeButton(k,$event)" />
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
                <Dropdown :model-value="buttonValue(k)" :options="layer?mouseActions.slice(0,-1):mouseActions" :aria-label="mouseButtons[k][0]" :disabled="busy || !!(layer && draft.buttons[k]===22)" @change="changeButton(k,$event)" />
              </div>
            </section>
          </div>
          <div class="sliders" data-gp-slider-draft @gp:slider-edit-cancel="cancelSlider">
            <Slider v-model="draft.speed" label="指针速度" :min="25" :max="250" unit="%" :disabled="busy" @gp:slider-edit-start="beginSlider('speed')" @commit="sliderDraft=undefined" />
            <Slider v-model="draft.deadzone" label="摇杆死区" :min="12" :max="45" unit="%" :disabled="busy" @gp:slider-edit-start="beginSlider('deadzone')" @commit="sliderDraft=undefined" />
          </div>
        </div>
        <footer class="editor-bar"><p v-if="error" class="error" role="alert">{{error}}</p><button class="apply" type="button" :disabled="disabled || busy" data-key-feedback-own-cue @click="applyDraft"><InlineIcon name="check" /> 保存配置</button></footer>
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
.editor-bar{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:9px 14px;border-block-end:1px solid var(--console-line,#343840)}
footer.editor-bar{justify-content:flex-end;border-block-end:0;border-block-start:1px solid var(--console-line,#343840)}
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
</style>
