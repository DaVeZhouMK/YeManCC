<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, watch, ref, shallowRef } from 'vue';
import Slider from './Slider.vue';
import icon from '@/assets/apps/lossless-scaling.png';
import { focusGamepadElement } from '@/gamepad/focus';
import { topGamepadModal } from '@/gamepad/controlScope';
import { captureKeyFeedbackActivationPower, captureKeyFeedbackGamepadPower, captureKeyFeedbackPopupActivation, createPopupKeyFeedback, type KeyFeedbackScope } from '@/bridge/keyFeedback';
import { readSteamLinkedConfig, type SteamLinkedConfig } from '@/bridge/steamLinkedConfig';
import { captureLsFileChoice, lsFileChoices, losslessVersionLabel, type LosslessPermit, type YLosslessOptions } from '@/bridge/quickapp';
import { yLosslessRows as rows, yDefaults } from './yLosslessOptions';
import {applyYSettings} from './applyYSettings';

const props = defineProps<{path:string; initial?:YLosslessOptions; origin:KeyFeedbackScope|null;
  permit:LosslessPermit; current:()=>boolean; manage:boolean; gameSetting?:string}>();
const emit=defineEmits<{close:[]; saved:[value:YLosslessOptions]; manage:[event:MouseEvent]}>();
const panel=ref<HTMLElement|null>(null);
const feedback=createPopupKeyFeedback('menu');
const draft=ref({...yDefaults,...props.initial});
const boot=ref<boolean|null>(null);
const selection=captureLsFileChoice();
const fileChoice=ref(selection.value);
const versionLabel=ref('启动版本 · 读取中…');
const readingBoot=ref(true);
const config=shallowRef<SteamLinkedConfig|null>(null);
const busy=ref(false), error=ref('');
const read=new AbortController();
const owns=()=>!!panel.value && topGamepadModal(document)===panel.value;
const current=()=>owns() && props.permit.current() && props.current() && selection.current();
function restoreDefaults(){
  if(busy.value||readingBoot.value||!current())return;
  draft.value={...yDefaults};
  fileChoice.value='auto';
  if(config.value)boot.value=false;
  error.value='';
}
function close(origin:KeyFeedbackScope|null){
  if(!owns()||busy.value)return;
  feedback.close(true,origin);
  emit('close');
}
function back(e:Event){
  if(!owns() || e.defaultPrevented)return;
  if(e.type==='keydown' && (e as KeyboardEvent).key!=='Escape')return;
  if(e.type==='gp:page-command' && (e as CustomEvent).detail?.action!=='back')return;
  e.preventDefault();e.stopImmediatePropagation();
  close(e instanceof KeyboardEvent?captureKeyFeedbackActivationPower(e):captureKeyFeedbackGamepadPower());
}
watch(fileChoice,(choice,_,cleanup)=>{
  let active=true;
  cleanup(()=>{active=false});
  versionLabel.value='启动版本 · 读取中…';
  void losslessVersionLabel(()=>{if(!active||read.signal.aborted)throw Error()},choice)
    .catch(()=>'启动版本 · 未识别')
    .then(label=>{if(active&&!read.signal.aborted)versionLabel.value=label});
},{immediate:true});
onMounted(async()=>{
  window.addEventListener('keydown',back,true);
  window.addEventListener('gp:page-command',back);
  window.addEventListener('ipc:gamepad-back',back,true);
  await nextTick();
  if(!owns())return;
  focusGamepadElement(panel.value!.querySelector('button[aria-pressed=true]'));
  feedback.show(panel.value,props.origin);

  const result=await readSteamLinkedConfig(read.signal).catch(()=>null);
  readingBoot.value=false;
  if(current()&&result&&result!=='pending'&&result.fixed.steamscale.token){
    config.value=result;
    boot.value=result.fixed.steamscale.enabled;
  }
});
onBeforeUnmount(()=>{
  read.abort();feedback.close(false);
  window.removeEventListener('keydown',back,true);
  window.removeEventListener('gp:page-command',back);
  window.removeEventListener('ipc:gamepad-back',back,true);
});
async function apply(){
  if(busy.value||readingBoot.value||!owns())return;
  if(!current()){error.value='状态已变化，请重新打开设置';return}
  if(draft.value.frame==='NONE'&&draft.value.scaling==='OFF'){error.value='请至少开启帧生成或缩放';return}
  const selected={...draft.value};
  busy.value=true;
  error.value='';
  try{
    await applyYSettings(props.path,selected,config.value,boot.value,props.permit,current,read.signal,{
      initial:props.initial??yDefaults,fileChanged:fileChoice.value!==selection.value,saveFileChoice:()=>selection.save(fileChoice.value),
    });
    feedback.close(false);
    emit('saved',selected);
  }catch{error.value='保存未确认，请重新打开设置'}
  finally{busy.value=false}
}
</script>
<template>
<Teleport to="body">
  <div class="y-ls-shade" @click.self="close(captureKeyFeedbackPopupActivation($event))">
    <section ref="panel" data-gp-modal data-gp-game-quick-dialog class="y-ls-settings" role="dialog" aria-modal="true" aria-label="小黄鸭设置" aria-describedby="y-ls-settings-hint">
      <header><img :src="icon" alt="">小黄鸭设置<small>{{versionLabel}}</small></header>
      <p id="y-ls-settings-hint">
        <span v-if="gameSetting">当前游戏配置：{{ gameSetting }}</span>
        以下画面设置仅用于新建游戏配置，不会修改已有配置。
      </p>
      <template v-for="(row,index) in rows" :key="row.key">
        <div class="ls-line">
          <b>{{row.name}}</b>
          <button v-for="([value,label],col) in row.choices" :key="value" type="button"
            :data-gp-row="index>1?index+1:index" :data-gp-col="col"
            :disabled="busy||(row.key==='multiplier'&&draft.frame==='NONE')" :aria-pressed="draft[row.key]===value"
            @click="Object.assign(draft,{[row.key]:value})">{{label}}</button>
        </div>
        <div v-if="index===1" class="ls-line" data-gp-row="2">
          <Slider gp-row="2" gp-col="0" v-model="draft.flow" label="缩放比例" :min="25" :max="100" :step="5" :disabled="busy||draft.frame==='NONE'" :value-text="draft.flow+'%'"/>
        </div>
      </template>
      <div class="ls-line">
        <b>{{readingBoot?'读取中…':config?'开机启动':'开机联动未确认'}}</b>
        <button v-for="(label,col) in ['关闭','跟随 YMCC']" :key="label" data-gp-row="6" :data-gp-col="col" type="button"
          :disabled="busy||!config" :aria-pressed="boot===(col===1)" @click="boot=col===1">{{label}}</button>
      </div>
      <div class="ls-line">
        <b>文件选择</b>
        <button v-for="({value,label},col) in lsFileChoices" :key="value" data-gp-row="7" :data-gp-col="col" type="button"
          :disabled="busy" :aria-pressed="fileChoice===value" @click="fileChoice=value">{{label}}</button>
      </div>
      <div v-if="error" class="ls-error" role="alert">{{error}}</div>
      <footer>
        <button type="button" data-gp-row="8" data-gp-col="0" :disabled="busy||readingBoot" @click="apply">应用</button>
        <button v-if="manage" type="button" data-gp-row="8" data-gp-col="1" :disabled="busy" @click="emit('manage',$event)">管理配置</button>
        <button type="button" data-gp-row="8" :data-gp-col="manage?2:1" :disabled="busy" data-key-feedback-own-cue @click="close(captureKeyFeedbackPopupActivation($event))">取消</button>
        <button type="button" data-gp-row="8" :data-gp-col="manage?3:2" :disabled="busy||readingBoot" @click="restoreDefaults">恢复默认</button>
      </footer>
    </section>
  </div>
</Teleport>
</template>
<style scoped>
.y-ls-shade{position:fixed;inset:0;z-index:30000;background:#0208119e;display:grid;place-items:center}
.y-ls-settings{box-sizing:border-box;width:min(450px,96vw);max-height:96vh;overflow:auto;display:grid;gap:7px;padding:14px;border-radius:13px;border:1px solid #344457;background:var(--bg-solid);box-shadow:0 18px 48px #0009;color:var(--text);font-size:14px;font-weight:650}
header,.ls-line,footer{display:flex;align-items:center;gap:6px}
header{font-size:1.3em;gap:10px;padding:3px 4px 0}
#y-ls-settings-hint{margin:0 4px 3px;color:var(--text-dim);font-size:13px;font-weight:500;line-height:1.4}
#y-ls-settings-hint span{display:block;color:var(--text);margin-bottom:2px}
header small{margin-left:auto;font-size:.66em;color:var(--text-dim);font-weight:400}
header img{width:25px;height:25px}
.ls-line{padding:7px 8px 7px 15px;background:var(--console-surface-alt);border-radius:8px}
.ls-line b{width:7em;font-weight:inherit}
button{flex:1;min-width:0;min-height:3em;cursor:pointer;font:inherit;color:inherit;border:1px solid #304052;border-radius:7px;background:#202c3c;white-space:nowrap;padding:0 3px}
button[aria-pressed=true],button:enabled:hover{color:var(--accent);border-color:var(--accent);background:var(--accent-surface)}
button:disabled{opacity:.45;cursor:default}
footer{margin-top:6px}footer button:first-child{background:var(--accent);color:#051421}
.ls-line :deep(.slider){flex:1;display:grid;align-items:center;grid-template-columns:7em 1fr 3.3em;gap:6px;min-height:3em;margin:0;padding:0}
.ls-line :deep(.slider-head){display:contents}
.ls-line :deep(.slider-val){grid-column:3;grid-row:1;text-align:center;font-size:inherit}
.ls-line :deep(.slider-track-wrap){grid-column:2;grid-row:1}
.ls-error{color:var(--danger)}
</style>
