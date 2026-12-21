<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import ControllerKeyboardSequence from '@/components/ControllerKeyboardSequence.vue';
import { keyboardSequenceFor, type KeyboardOutputKey } from '@/bridge/controllerKeyboardSequence';
import ControllerOutputKeyboard from '@/components/ControllerOutputKeyboard.vue';
import { focusGamepadElement } from '@/gamepad/focus';
import { isControlAvailable, topGamepadModal } from '@/gamepad/controlScope';
import InlineIcon from '@/components/InlineIcon.vue';
import SteamMenuKey from './SteamMenuKey.vue';
import { CONTROLLER_SHORTCUT_ACTIONS, actionById, type ControllerShortcutRule } from '@/bridge/controllerShortcutRules';
import { captureKeyFeedbackAction, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, feedbackOnGamepadReturn, sendKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
const props=defineProps<{variant:'tiles'|'steps'|'library';rule:ControllerShortcutRule;disabled:boolean;unselected?:boolean;summaryLabel?:string}>();
const root=ref<HTMLElement|null>(null);
const picker=ref<HTMLElement|null>(null);
const emit=defineEmits<{(event:'open',value:boolean):void;(event:'action',id:string,accepted:()=>void,button?:string):void;(event:'keyboard',id:string,keys:KeyboardOutputKey[],kind:'single'|'combo',accept:(changed:boolean)=>void):void;(event:'sequence',id:string,value:string,accept:(changed:boolean)=>void):void}>();
const keyboardOpen=ref(false);
let keyboardFeedback:KeyFeedbackScope|null=null;
let keyboardEntry: { ruleId: string; opener: HTMLElement; closingFrom?: Element | null } | null = null;
let pickerClosedByKeyboard = false;
let pickerBack:{power:KeyFeedbackScope|null; from:Element|null}|null=null;
const opened=ref(false),group=ref('前端呼出'),step=ref(0);
const groups=['前端呼出','系统动作','键盘按键','输入功能'];

const available=CONTROLLER_SHORTCUT_ACTIONS.filter(a=>a.available);
const current=computed(()=>actionById(props.rule.actionId));
const isKeyboard=computed(()=>props.rule.actionId.startsWith('keyboard.'));
const keyboardKeys=computed(()=>{if(!isKeyboard.value)return [];const step=keyboardSequenceFor(props.rule).steps.find(s=>'keys' in s);return step&&'keys' in step?step.keys:[]});
const keyboardPrimary = computed(() => keyboardKeys.value[keyboardKeys.value.length - 1]);
const currentKey=computed(()=>current.value?.parameters?.find(p=>p.id==='key')?.options?.find(o=>o.value===props.rule.params.key)?.label||String(props.rule.params.key||''));
const summary=computed(()=>props.unselected?'选择要执行的动作':props.summaryLabel?props.summaryLabel:isKeyboard.value?`键盘 · ${currentKey.value}`:current.value?.label||'选择输出动作');
const summaryDetail=computed(()=>!props.unselected && !current.value?.parameters?.length && current.value?.description || '选择功能或键盘按键');
const iconFor=(id:string)=>id.startsWith('keyboard.')?'keyboard':id.startsWith('input.')||id.startsWith('mouse.')?'gamepad':id.startsWith('display.')?'monitor':id.startsWith('power.')?'bolt':id.startsWith('window.')?'monitor':'settings';
type Choice = { id:string; label:string; button?:string };
const frontendId = 'input.frontendButton';
const steamKey = (id:string, button:unknown) => id === frontendId && (button === 'steam' || button === 'steamQuickAccess');
const steamSummary = computed(() => !props.unselected && steamKey(props.rule.actionId, props.rule.params.button));
const choices: Choice[] = available.flatMap<Choice>(action => {
  if (action.id !== frontendId) return action.id.startsWith('keyboard.') ? [] : [action];
  const options = action.parameters?.find(p => p.id === 'button')?.options ?? [];
  return options.map(({value, label}) => ({id:action.id, button:value, label}));
});
function choiceGroup(id:string, button:unknown) {
  if (id === 'window.summon' || steamKey(id,button)) return '前端呼出';
  return actionById(id)?.category === '输入' ? '输入功能' : '系统动作';
}
const shown = computed(() => {
  const list = choices.filter(a => choiceGroup(a.id,a.button) === group.value);
  return group.value === '前端呼出' ? list.sort((a,b) => Number(a.id === 'window.summon') - Number(b.id === 'window.summon')) : list;
});
function selected(action:Choice) {
  return !props.unselected && props.rule.actionId === action.id && (!action.button || action.button === props.rule.params.button);
}
const focusUnclaimed=(from:Element|null)=>document.activeElement===from||document.activeElement===document.body;
function ownsControl(target: HTMLElement | null): target is HTMLElement {
  if (!target?.isConnected || !root.value?.contains(target) || !isControlAvailable(target)) return false;
  const modal = topGamepadModal(target.getRootNode() as Document | ShadowRoot);
  return !modal || modal.contains(target);
}
function canActivate(event: MouseEvent): boolean {
  return !props.disabled && !keyboardOpen.value && event.currentTarget instanceof HTMLElement && ownsControl(event.currentTarget);
}

watch(keyboardOpen,value=>{
  const entry = keyboardEntry;
  emit('open',value||opened.value);
  if (value || !entry) return;
  keyboardEntry = null;
  const from = entry.closingFrom;
  if (from === undefined) return;
  const panel = from?.closest('[data-gp-modal="keyboard-output"]');
  void nextTick(() => {
    if (keyboardOpen.value || props.rule.id !== entry.ruleId || props.disabled) return;
    if (!focusUnclaimed(from) && document.activeElement !== entry.opener && !panel?.contains(document.activeElement)) return;
    const target = opened.value && ownsControl(entry.opener) ? entry.opener : root.value?.querySelector<HTMLElement>('.output-summary') ?? null;
    if (ownsControl(target)) focusGamepadElement(target);
  });
});
watch(opened,value=>{
  const keyboardOwnsReturn = pickerClosedByKeyboard;
  pickerClosedByKeyboard = false;
  const returning=pickerBack, ruleId=props.rule.id, from=document.activeElement;
  pickerBack=null;
  emit('open',value||keyboardOpen.value);
  if (keyboardOwnsReturn) return;
  void nextTick(()=>{
    if(opened.value!==value||keyboardOpen.value||props.rule.id!==ruleId)return;
    const target=root.value?.querySelector<HTMLElement>(value?'.output-types button, .output-categories button[aria-pressed=true], .output-choice':'.output-summary')??null;
    if (!ownsControl(target) || !focusUnclaimed(returning ? returning.from : from)) return;
    if(!value&&returning)feedbackOnGamepadReturn(target,focusGamepadElement,returning.power);
    else focusGamepadElement(target);
  });
});
onMounted(()=>window.addEventListener('ipc:gamepad-back',back));
onBeforeUnmount(()=>window.removeEventListener('ipc:gamepad-back',back));
watch(()=>props.rule.id,()=>{opened.value=false;keyboardOpen.value=false;step.value=0});
function openKeyboard(event:MouseEvent){
  keyboardEntry = { ruleId: props.rule.id, opener: event.currentTarget as HTMLElement };
  keyboardFeedback = captureKeyFeedbackPopupActivation(event);
  keyboardOpen.value = true;
}
function changePicker(event: MouseEvent, typesOnly = false) {
  if (!canActivate(event)) return;
  if (!typesOnly && isKeyboard.value && !props.unselected) { openKeyboard(event); return; }
  const confirm = captureKeyFeedbackAction(event);
  opened.value = !opened.value;
  group.value = typesOnly || props.unselected ? '前端呼出' : choiceGroup(props.rule.actionId, props.rule.params.button);
  step.value = 0;
  confirm?.();
}
function chooseGroup(value:string,event:MouseEvent){
  if (!opened.value || !canActivate(event)) return;
  if(value==='键盘按键'){openKeyboard(event);return}
  const enterList=props.variant==='steps'&&step.value===0;
  if (!enterList && group.value === value) return;
  const confirm = captureKeyFeedbackAction(event);
  group.value=value;step.value=1;
  if(enterList){
    const ruleId=props.rule.id, from=document.activeElement;
    void nextTick(()=>{
      if(!opened.value||keyboardOpen.value||step.value!==1||group.value!==value||props.rule.id!==ruleId||!focusUnclaimed(from))return;
      const current=root.value?.querySelector<HTMLElement>('.output-choice[aria-pressed=true]');
      const target=current??root.value?.querySelector<HTMLElement>('.output-choice')??null;
      if (ownsControl(target)) focusGamepadElement(target);
    });
  }
  confirm?.();
}
function returnToTypes(power?:KeyFeedbackScope|null){
  const ruleId=props.rule.id, category=group.value, from=document.activeElement;
  step.value=0;
  void nextTick(()=>{
    if(!opened.value||keyboardOpen.value||step.value!==0||props.rule.id!==ruleId||!focusUnclaimed(from))return;
    const types=root.value?.querySelectorAll<HTMLButtonElement>('.output-types button');
    const target=Array.from(types??[]).find(button=>button.dataset.outputGroup===category)??null;
    if (!ownsControl(target)) return;
    if(power!==undefined)feedbackOnGamepadReturn(target,focusGamepadElement,power);
    else focusGamepadElement(target);
  });
}
function returnToTypesFromClick(event: MouseEvent) {
  if (!opened.value || !step.value || !canActivate(event)) return;
  const confirm = captureKeyFeedbackAction(event);
  returnToTypes();
  confirm?.();
}
function cancelPicker(event: MouseEvent) {
  if (!opened.value || !canActivate(event)) return;
  const confirm = captureKeyFeedbackAction(event);
  opened.value = false;
  confirm?.();
}
function pick(choice: Choice, event: MouseEvent) {
  if (!opened.value || !canActivate(event) || !shown.value.includes(choice)) return;
  if (selected(choice)) { opened.value = false; return; }
  const confirm = captureKeyFeedbackAction(event);
  let accepted = false;
  emit('action', choice.id, () => { accepted = true; }, choice.button);
  if (!accepted) return;
  opened.value = false;
  step.value = 0;
  confirm?.();
}
function closeKeyboard(closePicker = false) {
  if (!keyboardEntry || !keyboardOpen.value) return;
  keyboardEntry.closingFrom = document.activeElement;
  keyboardOpen.value = false;
  if (closePicker && opened.value) {
    pickerClosedByKeyboard = true;
    opened.value = false;
    step.value = 0;
  }
}
function pickKeyboard(keys: KeyboardOutputKey[], power: KeyFeedbackScope | null, target: HTMLElement, kind: 'single' | 'combo') {
  const entry = keyboardEntry;
  if (!keyboardOpen.value || !entry || entry.ruleId !== props.rule.id || props.disabled) return;
  let changed: boolean | undefined;
  emit('keyboard', entry.ruleId, keys, kind, accepted => { changed = accepted; });
  if (changed === undefined) return;
  if (changed && power) sendKeyFeedback('DefaultOk', target, power);
  closeKeyboard(true);
}
function escapeOutput(event:KeyboardEvent){if(opened.value && !keyboardOpen.value && ownsControl(picker.value)){event.preventDefault();event.stopPropagation();if(!props.disabled)opened.value=false}}
function back(event:Event){
  const owner=root.value;
  if(event.defaultPrevented||keyboardOpen.value||!opened.value||!owner||!ownsControl(picker.value))return;
  event.preventDefault();event.stopImmediatePropagation();
  if (props.disabled) return;
  const from=document.activeElement;
  const power=owner.contains(from)?captureKeyFeedbackGamepadPower():null;
  if(props.variant==='steps'&&step.value){returnToTypes(power);return}
  pickerBack={power,from};opened.value=false;
}
</script>
<template>
 <section ref="root" class="output-action-editor" :data-output-variant="variant" @keydown.esc="escapeOutput" @ipc:gamepad-back="back">
  <div class="output-heading"><strong>输出动作</strong><button v-if="isKeyboard" class="output-type-change" type="button" :disabled="disabled" data-key-feedback-own-cue @click="changePicker($event,true)">更换输出类型</button><span v-else>执行什么</span></div>
  <button type="button" class="output-summary" :class="{'steam-summary':steamSummary}" :disabled="disabled" :aria-expanded="opened||keyboardOpen" data-key-feedback-own-cue aria-haspopup="dialog" @click="changePicker($event)"><SteamMenuKey v-if="steamSummary" :quick-access="rule.params.button==='steamQuickAccess'"/><InlineIcon v-else :name="iconFor(rule.actionId)"/><span class="output-summary-copy"><b>{{summary}}</b><small>{{summaryDetail}}</small></span><span class="output-change">点击更换动作</span></button>
  <div v-if="opened&&!keyboardOpen" ref="picker" class="output-picker" :class="{'output-library-overlay':variant==='library'}" :data-gp-modal="variant==='library'?'output-actions':undefined" role="dialog" aria-label="选择输出动作">
   <div class="picker-head"><strong>{{variant==='steps'&&step===0?'先选输出类型':'选择输出动作'}}</strong><button type="button" :disabled="disabled" data-key-feedback-own-cue @click="cancelPicker">取消</button></div>
   <template v-if="variant==='steps'&&step===0"><div class="output-types"><button v-for="g in groups" :key="g" type="button" :disabled="disabled" :data-output-group="g" data-key-feedback-own-cue @click="chooseGroup(g,$event)"><InlineIcon :name="g==='键盘按键'?'keyboard':g==='输入功能'?'gamepad':g==='前端呼出'?'monitor':'settings'"/><span>{{g}}</span><span aria-hidden="true">›</span></button></div></template>
   <template v-else>
    <div class="output-categories"><button v-if="variant==='steps'" type="button" :disabled="disabled" data-key-feedback-own-cue @click="returnToTypesFromClick">‹ 类型</button><button v-for="g in (variant==='steps'?[group]:groups)" :key="g" type="button" :disabled="disabled" :aria-pressed="group===g" data-key-feedback-own-cue @click="chooseGroup(g,$event)">{{g}}</button></div>
    <div class="output-action-grid" :class="{'frontend-actions':group==='前端呼出'}"><button v-for="action in shown" :key="action.button ?? action.id" type="button" :disabled="disabled" class="output-choice" :aria-pressed="selected(action)" data-key-feedback-own-cue @click="pick(action,$event)"><SteamMenuKey v-if="steamKey(action.id,action.button)" :quick-access="action.button==='steamQuickAccess'"/><InlineIcon v-else :name="iconFor(action.id)"/><span>{{action.label}}</span></button></div>
   </template>
  </div>
  <slot v-if="!opened||variant==='library'"/>
  <ControllerKeyboardSequence v-if="isKeyboard&&!unselected" :key="rule.id" :rule="rule" :disabled="disabled" @update="(id,value,accept)=>emit('sequence',id,value,accept)" @open="emit('open',$event)"/><ControllerOutputKeyboard v-if="keyboardOpen" :action-id="keyboardPrimary?.actionId ?? rule.actionId" :code="keyboardPrimary?.code ?? ''" :initial-keys="keyboardKeys" :open-feedback="keyboardFeedback" :commit-selection="pickKeyboard" @close="closeKeyboard()"/>
 </section>
</template>
<style scoped>
.output-action-editor{position:relative;display:grid;gap:9px;min-width:0}.output-heading{display:flex;align-items:center;justify-content:space-between}.output-heading strong{font-size:15px}.output-type-change{padding:4px 8px;font-size:11px}.output-heading>span{font-size:11px;color:var(--text-dim)}button{font:inherit;color:var(--text);border:1px solid var(--border);background:var(--bg-input);border-radius:7px;cursor:pointer}button:disabled{opacity:.65;cursor:default}.output-summary{display:grid;grid-template-columns:24px minmax(0,1fr);align-items:center;gap:11px;min-height:64px;width:100%;padding:12px;text-align:left;border-color:color-mix(in srgb,var(--accent) 42%,var(--border));background:color-mix(in srgb,var(--accent) 9%,var(--bg-panel))}.output-summary>.inline-icon{font-size:23px;flex-shrink:0;color:var(--accent)}.output-summary-copy{display:grid;gap:5px;min-width:0}.output-summary b{font-size:16px}.output-summary small{font-size:11px;color:var(--text-dim)}.output-change{grid-column:1/-1;display:flex;justify-content:center;align-items:center;min-height:40px;font-size:14px;font-weight:700;background:color-mix(in srgb,var(--accent) 20%,var(--bg-input));border:1px solid var(--accent);border-radius:7px;color:var(--accent);white-space:nowrap}.picker-head{display:flex;justify-content:space-between;align-items:center;gap:10px}.picker-head strong{font-size:13px}.picker-head button{padding:7px 12px}.output-picker{display:grid;align-content:start;gap:9px;min-width:0}.output-categories,.keyboard-categories{display:flex;gap:5px;flex-wrap:wrap}.output-categories button{flex:1;min-height:36px;padding:6px;font-size:12px;white-space:nowrap}.keyboard-categories button{padding:6px 8px;min-height:32px;font-size:11px}.output-action-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.output-choice{display:flex;align-items:center;gap:8px;min-height:43px;padding:8px;text-align:left;font-size:12px}.output-choice .inline-icon{font-size:17px;color:var(--text-dim);flex-shrink:0}.output-key-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px}.output-key{display:grid;place-items:center;gap:3px;min-height:54px;padding:5px 2px;font-size:12px}button[aria-pressed=true]{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 16%,var(--bg-input));color:var(--accent)}.output-types{display:grid;gap:8px}.output-types button{display:flex;align-items:center;gap:12px;padding:12px;min-height:56px;font-size:14px}.output-types button>span:last-child{margin-left:auto}.output-library-overlay{position:fixed;inset:100px 175px 90px;z-index:25;padding:18px 22px;overflow:auto;border:1px solid var(--border);border-radius:12px;background:var(--bg-solid);box-shadow:0 0 0 1500px rgba(0,0,0,.55)}.output-library-overlay .output-action-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.output-library-overlay .output-choice{min-height:62px;font-size:14px}.output-library-overlay .output-key-grid{grid-template-columns:repeat(11,minmax(0,1fr))}.output-library-overlay .output-key{min-height:48px;font-size:14px}
.output-action-editor:has(> .output-picker) .output-summary{min-height:46px;padding:8px 12px}
.output-action-editor:has(> .output-picker) .output-summary small,.output-action-editor:has(> .output-picker) .output-change{display:none}
.output-categories,.output-types{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.output-types button{min-width:0;padding:8px;gap:6px;white-space:nowrap}
.output-action-grid.frontend-actions{grid-template-columns:1fr}
.frontend-actions .output-choice{min-height:40px}
.output-summary.steam-summary{grid-template-columns:36px minmax(0,1fr)}
.steam-summary>.steam-menu-key,.frontend-actions [aria-pressed=true]>.steam-menu-key{color:var(--accent)}
.frontend-actions .output-choice>.inline-icon{width:36px}
</style>
