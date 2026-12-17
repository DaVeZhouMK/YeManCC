<script setup lang="ts">
import {computed,nextTick,onActivated,onBeforeUnmount,onDeactivated,onMounted,ref,watch} from 'vue';
import AppIcon from './AppIcon.vue';
import {dialog,keyboard} from '@/bridge/api';
import {isNativeRuntime} from '@/bridge/ipc';
import {captureSharedPowerPublicationPermit,getSharedPowerLifecycle,onSharedPowerLifecycle,sharedPowerOperationKey,type SharedPowerLifecycleSnapshot} from '@/bridge/powerLifecycleState';
import {getMouseModeState,setMouseModePolicy,type MouseModeState} from '@/bridge/gameproc';
import {mouseModeState,acceptMouseModeState} from '@/bridge/mouseModeState';
import type {MouseModePresentation,MousePolicyMode} from '@/bridge/mouseModePresentation';
import {getMouseAutoRules,setMouseAutoRuleList,type MouseAutoRules,type MouseRuleKind} from '@/bridge/mouseAutoRules';
import {focusGamepadElement} from '@/gamepad/focus';
import {isControlAvailable,openGamepadDropdown,topGamepadModal} from '@/gamepad/controlScope';
import {captureKeyFeedbackAction,captureKeyFeedbackGamepadPower,captureKeyFeedbackPopupActivation,feedbackOnGamepadReturn,sendKeyFeedback,type KeyFeedbackScope} from '@/bridge/keyFeedback';
const props=defineProps<{steamDeckActive?:boolean;disabled?:boolean;persona?:string}>();
const emit=defineEmits<{backendRead:[backend:'ymcc'|'joyxoff',scope:string]}>();
const modes=[{value:'off',label:'关闭'},{value:'auto',label:'自动'},{value:'on',label:'开启'}] as const;
const lists=[{kind:'blacklist',label:'鼠标黑名单',hint:'对焦这些程序时关闭鼠标'},{kind:'whitelist',label:'鼠标白名单',hint:'对焦这些程序时开启鼠标'}] as const;
const rules=ref<MouseAutoRules>({blacklist:[],whitelist:[]});
const loaded=ref(false),busy=ref(false),error=ref('');
const editor=ref<MouseRuleKind|null>(null),draft=ref('');
const launchingKeyboard=ref(false);
const root=ref<HTMLElement|null>(null);
let alive=true;
let active=false,refreshQueued=false,readRevision=0,admittingRead=false;
let editorSession=0;
const scope=ref<string>();
const modeLoaded=ref(false);
let savedMode:MouseModeState['savedMode'];
let scopeAbort:AbortController|undefined,stopPower:(()=>void)|undefined;
let scopePublication:number|undefined;
let activeRead:{owner:AbortController|undefined;revision:number;confirmed:boolean;canRetry:boolean}|undefined;
const powerKey=(state:SharedPowerLifecycleSnapshot|null=getSharedPowerLifecycle())=>
  isNativeRuntime===true?(state?.scopeReadbackPending?undefined:sharedPowerOperationKey(state)):'browser';
const ownsPower=(owner:AbortController|undefined)=>{
  const power=getSharedPowerLifecycle();
  return alive&&owner!==undefined&&scopeAbort===owner&&scope.value===powerKey(power)&&
    (isNativeRuntime!==true||scopePublication===power?.publicationRevision);
};
const current=(owner:AbortController|undefined,revision:number)=>ownsPower(owner)&&active&&revision===readRevision;
const visibleMode=computed(()=>modeLoaded.value?mouseModeState.value:null);
function hasMouseModeReadback(state:MouseModePresentation|null):boolean {
  // A provider may fail to apply the requested action yet still report its actual state and control rights.
  return !!state&&(state.ok||(state.provider==='ymcc'&&state.stateKnown&&state.controlAllowed&&!state.pending));
}
function acceptSavedMode(state:MouseModeState|null){
  const value=state?.savedMode;
  if(value===null||value==='off'||value==='auto'||value==='on')savedMode=value;
}
const desktopReady=computed(()=>!props.steamDeckActive&&visibleMode.value?.provider==='ymcc'&&hasMouseModeReadback(visibleMode.value));
const blocked=computed(()=>!desktopReady.value||props.disabled||visibleMode.value?.controlAllowed!==true||busy.value);
async function refresh(canRetry=true){
  const owner=scopeAbort;
  const revision=readRevision;
  if(!refreshQueued||!current(owner,revision)||busy.value)return;
  refreshQueued=false;
  busy.value=true;
  const read=activeRead={owner,revision,confirmed:false,canRetry};
  let stateError='';
  try{
    const before=mouseModeState.value;
    const state=await getMouseModeState(owner?.signal,true).catch(e=>{stateError=String(e.message||e);return null;});
    if(!current(owner,revision))return;
    modeLoaded.value=false;savedMode=undefined;
    if(state&&(!props.steamDeckActive||state.provider==='steam')){
      acceptSavedMode(state);
      admittingRead=true;
      try{
        const admitted=acceptMouseModeState(state);
        // A newer same-owner notification can overtake the read, but an older cache cannot unlock the page.
        const latest=mouseModeState.value;
        modeLoaded.value=hasMouseModeReadback(latest)&&(admitted||!!latest&&latest!==before&&latest.provider===state.provider&&latest.sequence>(state.sequence??0));
      }finally{admittingRead=false;}
    }
    const backend=mouseModeState.value?.backend;
    if(modeLoaded.value&&scope.value&&(backend==='ymcc'||backend==='joyxoff'))emit('backendRead',backend,scope.value);
    if(!modeLoaded.value&&!props.steamDeckActive)stateError=stateError||state?.error||'鼠标挡位读取失败';
    const value=await getMouseAutoRules(owner?.signal);
    if(!current(owner,revision))return;
    rules.value=value;loaded.value=true;
    error.value=stateError;
  }
  catch(e){if(current(owner,revision)){loaded.value=false;error.value=stateError||(e as Error).message;}}
  finally{
    if(activeRead===read)activeRead=undefined;
    const retry=read.confirmed&&current(owner,revision)&&!refreshQueued&&(!loaded.value||!modeLoaded.value);
    if(retry)refreshQueued=true;
    finish(owner,!retry);
  }
}
function invalidate(){
  savedMode=undefined;
  ++readRevision;
  ++editorSession;editor.value=null;draft.value='';launchingKeyboard.value=false;
  loaded.value=modeLoaded.value=false;error.value='';
  rules.value={blacklist:[],whitelist:[]};
}
function refreshForPage(){
  invalidate();
  if(!active)return;
  refreshQueued=true;
  void nextTick(refresh);
}
function finish(owner:AbortController|undefined,canRetry=true){
  if(!ownsPower(owner))return;
  busy.value=false;
  if(refreshQueued)void nextTick(()=>refresh(canRetry));
}
watch([()=>props.persona,()=>props.steamDeckActive],refreshForPage,{flush:'sync'});
watch(()=>mouseModeState.value?.provider==='steam',()=>{if(!admittingRead)refreshForPage();},{flush:'sync'});
async function selectMode(mode:MousePolicyMode,event:MouseEvent){
  const owner=scopeAbort,revision=readRevision;
  if(blocked.value||!current(owner,revision)||!ownsRulesPanel())return;
  const before=mouseModeState.value;
  if(before?.mode===mode&&savedMode===mode&&before.ok&&before.stateKnown&&!before.pending)return;
  const confirm=captureKeyFeedbackAction(event);
  const target=event.currentTarget;
  const retryTarget=target instanceof HTMLElement&&target===document.activeElement?target:null;
  busy.value=true;error.value='';
  try{
    const state=await setMouseModePolicy(mode,undefined,owner?.signal,savedMode??null);
    if(!current(owner,revision))return;
    if(state.superseded!==true&&state.pending!==true)acceptSavedMode(state);
    const admitted=acceptMouseModeState(state);
    if(!admitted&&state.provider==='steam'&&state.controlAllowed===false&&mouseModeState.value===before)modeLoaded.value=false;
    if(admitted&&state.stateKnown===true)window.dispatchEvent(new CustomEvent('gp:mouse-mode',{detail:state}));
    if(state.ok!==true)throw Error(state.error||'鼠标挡位切换失败');
    if(confirm&&current(owner,revision)&&admitted&&state.provider==='ymcc'&&state.controlAllowed===true&&state.stateKnown===true&&
       state.pending!==true&&state.superseded!==true&&state.desktopVirtualBlocked!==true&&state.policyChanged===true&&state.savedMode===mode&&
       state.mode===mode&&mouseModeState.value?.mode===mode&&ownsRulesPanel())confirm();
  }
  catch(e){
    if(!current(owner,revision))return;
    error.value=(e as Error).message;
    if(retryTarget)void nextTick(()=>{
      if(current(owner,revision)&&!blocked.value&&document.activeElement===document.body&&
         ownsRulesPanel()&&isControlAvailable(retryTarget))focusGamepadElement(retryTarget,{scroll:'preserve'});
    });
  }finally{finish(owner);}
}
function focusAdd(kind:MouseRuleKind,backPower?:KeyFeedbackScope|null){void nextTick(()=>{
  const target=root.value?.querySelector<HTMLElement>(`[data-mouse-add="${kind}"]`)??null;
  if(backPower===undefined)focusGamepadElement(target);
  else feedbackOnGamepadReturn(target,focusGamepadElement,backPower);
});}
function closeEditor(backPower?:KeyFeedbackScope|null){const kind=editor.value;editorSession++;editor.value=null;draft.value='';launchingKeyboard.value=false;if(kind)focusAdd(kind,backPower);}
function openEditor(kind:MouseRuleKind){editorSession++;editor.value=kind;draft.value='';launchingKeyboard.value=false;void nextTick(()=>focusGamepadElement(root.value?.querySelector<HTMLElement>('.mouse-rule-editor input')??null));}
function ownsRulesPanel(): boolean {
  const panel=root.value;
  if(!active||!panel?.isConnected||!isControlAvailable(panel))return false;
  const modal=topGamepadModal(document);
  return (!modal||modal.contains(panel))&&!openGamepadDropdown(modal);
}
function toggleEditor(kind:MouseRuleKind,event:MouseEvent){
  if(blocked.value||!loaded.value||!ownsRulesPanel())return;
  const confirm=captureKeyFeedbackAction(event);
  if(editor.value===kind)closeEditor();else openEditor(kind);
  confirm?.();
}
async function showKeyboard(event:MouseEvent){
  const owner=scopeAbort,revision=readRevision,session=editorSession;
  if(blocked.value||launchingKeyboard.value||!editor.value||!current(owner,revision)||!ownsRulesPanel())return;
  const confirm=captureKeyFeedbackAction(event);
  launchingKeyboard.value=true;
  try{
    const launched=await keyboard.open();
    if(launched===true&&confirm&&current(owner,revision)&&session===editorSession&&!blocked.value&&ownsRulesPanel())confirm();
  }catch{/* A failed launch does not confirm. */}
  finally{if(current(owner,revision)&&session===editorSession)launchingKeyboard.value=false;}
}
async function save(kind:MouseRuleKind,values:string[],retryTarget?:HTMLElement,permit?:ReturnType<typeof captureSharedPowerPublicationPermit>){
  const owner=scopeAbort,revision=readRevision;
  const session=editorSession;
  if(blocked.value||!loaded.value||!current(owner,revision))return false;busy.value=true;error.value='';
  try{
    const result=await setMouseAutoRuleList(kind,values,rules.value,owner?.signal,permit);
    if(!current(owner,revision))return false;
    const value=result.rules;
    if(!result.ok){
      rules.value=value;error.value='鼠标名单已更新，本次未保存。';
      if(retryTarget)void nextTick(()=>{
        const focused=document.activeElement;
        if(current(owner,revision)&&session===editorSession&&ownsRulesPanel()&&
           (focused===document.body||focused===retryTarget)&&isControlAvailable(retryTarget))
          focusGamepadElement(retryTarget,{scroll:'preserve'});
      });
      return false;
    }
    const returned=value[kind],other=value[kind==='blacklist'?'whitelist':'blacklist'];
    const requested=new Set(values);
    // Native updates both lists in one write. Do not acknowledge a partial move.
    if(returned.length!==values.length||returned.some((file,i)=>file!==values[i])||other.some(file=>requested.has(file)))
      throw Error('鼠标名单回读与本次修改不一致');
    if(alive)rules.value=value;
    return true;
  }
  catch(e){if(current(owner,revision))error.value=(e as Error).message;return false;}finally{finish(owner);}
}
function confirmRule(origin:KeyFeedbackScope|null){
  if(origin&&ownsRulesPanel())sendKeyFeedback('DefaultOk',root.value,origin);
}
async function add(path=draft.value,origin:KeyFeedbackScope|null=null,retryTarget?:HTMLElement,permit?:ReturnType<typeof captureSharedPowerPublicationPermit>){
  const kind=editor.value,session=editorSession;if(!kind||blocked.value||!loaded.value)return;
  const file=path.trim().split(/[\\/]/).pop()?.toLowerCase()??'';
  if(!file.endsWith('.exe')||/[<>:"|?*\x00-\x1f]/.test(file)||file.length>200||file.length<=4){error.value='请输入完整进程名，例如 program.exe';return;}
  if(rules.value[kind].includes(file)){error.value='该程序已在当前名单中';return;}
  if(await save(kind,[...rules.value[kind],file],retryTarget,permit)&&alive&&session===editorSession&&(!permit||permit.current())){
    confirmRule(origin);
    closeEditor();
  }
}
function submitRule(event:MouseEvent){
  const target=event.currentTarget;
  void add(draft.value,captureKeyFeedbackPopupActivation(event),target instanceof HTMLElement&&target===document.activeElement?target:undefined);
}
async function remove(kind:MouseRuleKind,file:string,event:MouseEvent){
  const origin=captureKeyFeedbackPopupActivation(event),session=editorSession;
  if(!rules.value[kind].includes(file))return;
  if(await save(kind,rules.value[kind].filter(v=>v!==file))&&alive&&session===editorSession){
    confirmRule(origin);
    focusAdd(kind);
  }
}
async function choose(event:MouseEvent){
  const owner=scopeAbort,revision=readRevision;
  if(blocked.value||!editor.value||!current(owner,revision)||!ownsRulesPanel())return;
  const permit=captureSharedPowerPublicationPermit();
  if(!permit?.current())return;
  const origin=captureKeyFeedbackPopupActivation(event),session=editorSession;
  const ownsPicker=()=>permit.current()&&current(owner,revision)&&session===editorSession&&ownsRulesPanel();
  try{
    const path=await dialog.openFile([{name:'可执行程序',extensions:['exe']}],owner?.signal,permit.wire);
    if(path&&ownsPicker())await add(path,origin,undefined,permit);
  }catch(e){if(ownsPicker())error.value=(e as Error).message;}
}
function pageCommand(event:Event){if((event as CustomEvent<{action:string}>).detail?.action==='back')back(event);}
function back(event:Event){if(!editor.value||event.defaultPrevented||!ownsRulesPanel())return;event.preventDefault();closeEditor(captureKeyFeedbackGamepadPower());}
function updatePower(state:SharedPowerLifecycleSnapshot|null){
  const next=powerKey(state);
  const publication=isNativeRuntime===true&&next?state?.publicationRevision:undefined;
  if(next===scope.value&&publication===scopePublication)return;
  scope.value=next;
  scopePublication=publication;
  scopeAbort?.abort();scopeAbort=next?new AbortController():undefined;
  busy.value=false;
  refreshForPage();
}
function activate(){if(!active){active=true;refreshForPage();}}
onMounted(()=>{
  if(isNativeRuntime===true)stopPower=onSharedPowerLifecycle(updatePower,{
    observeNotificationSequence:true,observePublicationRevision:true,observeSuspendSerial:true,
    onReadyRecheck:state=>{
      const owner=scopeAbort;
      if(!current(owner,readRevision)||(loaded.value&&modeLoaded.value)||powerKey(state)!==scope.value)return;
      if(!busy.value){refreshQueued=true;void nextTick(refresh);}
      else if(activeRead?.owner===owner&&activeRead?.revision===readRevision&&activeRead.canRetry)activeRead.confirmed=true;
    },
  });
  updatePower(getSharedPowerLifecycle());
  activate();
  window.addEventListener('ipc:gamepad-back',back);window.addEventListener('gp:page-command',pageCommand);
});
onActivated(activate);
onDeactivated(()=>{active=false;refreshQueued=false;invalidate();});
onBeforeUnmount(()=>{alive=false;stopPower?.();scopeAbort?.abort();window.removeEventListener('ipc:gamepad-back',back);window.removeEventListener('gp:page-command',pageCommand);});
</script>
<template>
  <div ref="root" class="mouse-settings" aria-label="鼠标模式设置">
    <h3 class="card-title mouse-settings-title"><AppIcon name="mouse-solid"/>鼠标模式</h3>
    <div class="mouse-policy-modes" role="group" aria-label="鼠标模式" data-gp-group="mouse-policy">
      <button v-for="mode in modes" :key="mode.value" type="button" :data-mouse-policy="mode.value" :aria-pressed="desktopReady&&visibleMode?.mode===mode.value" :disabled="blocked" data-key-feedback-own-cue @click="selectMode(mode.value,$event)">{{mode.label}}</button>
    </div>
    <p v-if="steamDeckActive || visibleMode?.provider === 'steam'" class="mouse-settings-hint" role="status">由 Steam 管理，挡位不可切换</p>
    <slot name="backend" :busy="busy" :desktopReady="desktopReady"/>
    <template v-if="visibleMode?.backend==='joyxoff'||visibleMode?.backend==='ymcc'">
    <section v-for="list in lists" :key="list.kind" class="mouse-rule-list" :data-mouse-rule-list="list.kind">
      <div class="mouse-rule-heading"><h4>{{list.label}} <small>{{rules[list.kind].length}}</small></h4><button type="button" :data-mouse-add="list.kind" :disabled="blocked||!loaded" :aria-expanded="editor===list.kind" data-key-feedback-own-cue @click="toggleEditor(list.kind,$event)">{{editor===list.kind?'收起':'添加程序'}}</button></div>
        <p class="mouse-settings-hint">{{visibleMode.backend==='ymcc'&&list.kind==='blacklist'?'自动 / 开启':'自动'}}</p>
      <ul v-if="rules[list.kind].length"><li v-for="file in rules[list.kind]" :key="file"><span>{{file}}</span><button type="button" :disabled="blocked" :aria-label="'移除 '+file" data-key-feedback-own-cue @click="remove(list.kind,file,$event)">移除</button></li></ul>
      <p v-else class="mouse-rule-empty">{{loaded?'未添加程序，沿用系统规则':'名单尚未读取'}}</p>
      <form v-if="editor===list.kind" class="mouse-rule-editor" @submit.prevent="add()" @keydown.esc.prevent="closeEditor()">
        <label :for="'mouse-rule-'+list.kind">进程名</label><input :id="'mouse-rule-'+list.kind" v-model="draft" :disabled="blocked" placeholder="program.exe" autocomplete="off" spellcheck="false"/>
        <div class="mouse-rule-actions"><button type="button" :disabled="blocked" data-key-feedback-own-cue @click="choose">选择 EXE</button><button type="button" :disabled="blocked||launchingKeyboard" data-mouse-keyboard data-key-feedback-own-cue @click="showKeyboard">键盘</button><button type="submit" :disabled="blocked||!draft.trim()" data-key-feedback-own-cue @click.prevent="submitRule">保存</button></div>
      </form>
    </section>
    </template>
    <p v-if="error" role="alert" class="mouse-settings-error">{{error}}</p>
  </div>
</template>
<style scoped>
.mouse-settings{display:flex;flex-direction:column;gap:10px;min-width:0}
.mouse-settings-title{display:flex;align-items:center;gap:7px;margin:0}
.mouse-settings-title .app-icon{color:#eef0f2;font-size:21px}
.mouse-policy-modes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
.mouse-settings button{min-height:34px;border:1px solid var(--console-line,#2a3342);border-radius:var(--radius-ctrl);background:var(--bg-input);color:var(--text);padding:6px 10px;font:inherit;font-size:12px;cursor:pointer}
.mouse-policy-modes button[aria-pressed=true]{background:var(--accent-surface);border-color:var(--accent-border);color:var(--accent)}
.mouse-settings button:disabled{opacity:.45;cursor:default}
.mouse-settings button:focus-visible,.mouse-settings input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.mouse-settings-hint{margin:0;color:var(--text-dim);font-size:11px;line-height:1.6}
.mouse-rule-list{border:1px solid var(--console-line,#2a3342);border-radius:var(--radius-ctrl);padding:10px;min-width:0}
.mouse-rule-heading{display:flex;align-items:center;justify-content:space-between;gap:8px}
.mouse-rule-heading h4{margin:0;font-size:13px}.mouse-rule-heading small{font-size:11px;color:var(--text-dim);margin-left:4px}
.mouse-rule-list ul{list-style:none;padding:0;margin:7px 0 0;display:flex;flex-direction:column;gap:5px}
.mouse-rule-list li{display:flex;align-items:center;gap:8px}.mouse-rule-list li span{flex:1;min-width:0;overflow-wrap:anywhere;font-size:12px}
.mouse-rule-empty{margin:8px 0 0;color:var(--text-dim);font-size:11px}
.mouse-rule-editor{display:flex;flex-direction:column;gap:7px;margin-top:9px;padding-top:9px;border-top:1px solid var(--console-line,#2a3342)}
.mouse-rule-editor label{font-size:11px;color:var(--text-dim)}
.mouse-rule-editor input{min-width:0;max-width:100%;width:100%;box-sizing:border-box;border:1px solid var(--console-line,#2a3342);border-radius:var(--radius-ctrl);background:var(--bg-input);color:var(--text);padding:8px;font-size:13px}
.mouse-rule-actions{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px}
.mouse-settings-error{margin:0;color:var(--danger);font-size:12px;overflow-wrap:anywhere}
</style>
