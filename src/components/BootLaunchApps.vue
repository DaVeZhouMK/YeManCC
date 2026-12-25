<script setup lang="ts">
import {uiText} from '@/locale/render';
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, watch } from 'vue';
import { bootLaunchDelay, isBootFrontendPath, isBuiltinBootApp, type BootConfig, type BootModeSnapshot } from '@/bridge/bootModeModel';
import { duplicateStartupPaths, startupCollisionKey, reservedStartupId, quickAppPathKey as key } from '@/bridge/quickAppDefaults';
import { STEAM_ADDONS, type SteamAddonKey } from '@/bridge/yeman';
import type { SteamLinkedConfig, SteamLinkedCustomRow } from '@/bridge/steamLinkedConfig';
import { captureKeyFeedbackAction } from '@/bridge/keyFeedback';
import { focusGamepadElement } from '@/gamepad/focus';
import AppIcon from './AppIcon.vue';
import InlineIcon from './InlineIcon.vue';
import Dropdown from './Dropdown.vue';
import Slider from './Slider.vue';

type Source = SteamAddonKey | SteamLinkedCustomRow;
type Row = {
  module:string; name:string; path:string; enabled:boolean; visible:boolean;
  source?:Source; missing?:boolean; unknown?:boolean; duplicate?:boolean; reservedId?:boolean;
};
const props = defineProps<{
  apps:{name:string;path:string}[]; snapshot:BootModeSnapshot; blocked:boolean; linkedReady:boolean; added?:string; unresolved?:readonly string[];
  config:SteamLinkedConfig|null; custom:SteamLinkedCustomRow[];
  save:(module:'audioOptimization'|'softwareLaunch', value:BootConfig, confirmTiming?:boolean)=>Promise<boolean>;
  edit:(source:Source, enabled:boolean, remove:boolean)=>Promise<boolean>;
}>();
const emit = defineEmits<{ browse:[event:MouseEvent]; launch:[event:MouseEvent,path:string,source:Source] }>();
// FxSound belongs to the boot document. Only list actions and shared timing
// require an acknowledged linked-app read; all actions still obey power/busy.
const disabled = computed(()=>props.blocked || !props.linkedReady);
const rowDisabled = (row:Row)=>row.module==='audioOptimization' ? props.blocked : disabled.value;
const host = ref<HTMLElement>();
function restoreFocus(target:Element|null) {
  if (target instanceof HTMLElement && host.value?.contains(target) && target.isConnected &&
      (document.activeElement===document.body || document.activeElement===target))
    focusGamepadElement(target);
}
let lastFocus:Element|null=null;
watch([()=>props.blocked,disabled],([blocked,listDisabled])=>{
  const active=document.activeElement;
  if (host.value?.contains(active)) lastFocus=active;
  if (!lastFocus || blocked || (listDisabled && !lastFocus.closest('[data-app-module="audioOptimization"]'))) return;
  const target=lastFocus;
  lastFocus=null;
  void nextTick(()=>restoreFocus(target));
});
async function setTiming(timing:string|number) {
  if (disabled.value) return;
  const target=host.value?.querySelector('[data-field="softwareLaunch.timing"] button');
  if (await props.save('softwareLaunch',{...launch.value,timing},true)) {
    await nextTick();
    restoreFocus(target??null);
  }
}
const adding = ref(false), addButton = ref<HTMLButtonElement>();
const delayDraft = ref<number>();
const launch = computed(()=>props.snapshot.softwareLaunch);
const savedDelay = computed(()=>bootLaunchDelay(launch.value.delay));
const delayDisabled = computed(()=>disabled.value || launch.value.timing==='manual');
let delayEpoch = 0, editingDelay = false;
const delayScope = ()=>delayDisabled.value ? undefined : String(delayEpoch);
function cancelDelay() {
  editingDelay=false;
  delayDraft.value=undefined;
}
function retireDelay() {
  ++delayEpoch;
  if (!editingDelay) { delayDraft.value=undefined; return; }
  cancelDelay();
  // Drop the armed controller range as well as the displayed preview. A late
  // change from the old edit must not commit against a refreshed document.
  if (host.value) window.dispatchEvent(new CustomEvent('gp:slider-edit-invalidated',{detail:{panel:host.value}}));
}
watch([launch,delayDisabled],retireDelay);
onDeactivated(retireDelay);
onBeforeUnmount(retireDelay);
const needsTiming = computed(()=>props.unresolved?.includes('softwareLaunch') === true);
const needsAudio = (row:Row)=>row.module==='audioOptimization' && props.unresolved?.includes('audioOptimization') === true;
const timing = [
  {value:'scene',label:'开机时'}, {value:'steam',label:'Steam 连接后'}, {value:'manual',label:'仅手动'},
];
function strings(value:unknown):string[] {
  return Array.isArray(value) ? value.filter((entry):entry is string=>typeof entry==='string') : [];
}
function launchDisplayName(row:Row) {
  return row.module==='custom'||row.module==='softwareLaunch' ? row.name : uiText(row.name)
}
const rows = computed<Row[]>(()=>{
  const audio = props.snapshot.audioOptimization;
  const list:Row[] = [{module:'audioOptimization',name:'FxSound',path:'',enabled:audio.enabled===true,visible:true}];
  for (const app of STEAM_ADDONS) {
    const state=props.config?.fixed[app.key], duck=app.key==='steamscale';
    list.push({module:duck?'frameGeneration':'steamcheat',name:duck?'小黄鸭':'修改器合集',path:app.exe,
      source:app.key,enabled:!!state?.enabled,unknown:!state?.token,
      visible:true});
  }
  const reserved = new Set<string>(), duplicates=duplicateStartupPaths(props.custom);
  for (const row of props.custom) {
    const id=startupCollisionKey(row.exe);
    reserved.add(id);
    list.push({module:'custom',name:row.name,path:row.exe,enabled:row.enabled,visible:true,source:row,unknown:!row.token,duplicate:duplicates.has(id),
      reservedId:!!props.config && reservedStartupId(props.config.fixed,row.id)});
  }
  const selected = new Set(strings(launch.value.paths).map(key));
  const listed = new Set([...selected,...strings(launch.value.listed).map(key)]);
  const library = new Map<string,Row>();
  // Keep the raw library as the save baseline. As in the startup reader,
  // ignore broken rows and use the first matching Windows path.
  for (const app of props.apps) {
    if (typeof app?.path !== 'string') continue;
    const path=app.path.trim(), id=key(path);
    if (!path || isBootFrontendPath(path) || isBuiltinBootApp(path) || reserved.has(startupCollisionKey(path)) || library.has(id)) continue;
    const name=typeof app.name==='string' && app.name.trim() ? app.name : path.split(/[\\/]/).pop() || path;
    library.set(id,{module:'softwareLaunch',name,path,enabled:selected.has(id),visible:listed.has(id)});
  }
  for (const path of [...strings(launch.value.paths),...strings(launch.value.listed)]) {
    if (!library.has(key(path)) && !reserved.has(startupCollisionKey(path)) && !isBootFrontendPath(path) && !isBuiltinBootApp(path))
      library.set(key(path),{module:'softwareLaunch',name:(path.split(/[\\/]/).pop()||path)+'（已移出应用库）',
        path,enabled:false,visible:true,missing:true});
  }
  return [...list,...library.values()];
});
const visible = computed(()=>rows.value.filter(row=>row.visible));
const choices = computed(()=>rows.value.filter(row=>!row.visible));
const patch = (value:BootConfig)=>props.save('softwareLaunch',{...launch.value,...value});
// These three presets are fixed rows. Legacy hidden flags only hid a
// shortcut; showing it again must never grant permission to auto-start.
const removable=(row:Row)=>row.module==='custom'||row.module==='softwareLaunch';
const shadowedGrant=(row:Row)=>row.module==='custom' &&
  strings(launch.value.paths).some(path=>key(path)===key(row.path));
async function change(row:Row,enabled:boolean,remove=false) {
  if (rowDisabled(row) || row.unknown || (remove&&!removable(row))) return false;
  if (row.source) {
    if (typeof row.source !== 'string') {
      // Revoke a shadowed quick-library grant before changing its native
      // owner. A missing custom file must not turn an explicit OFF back on.
      const revoke = !enabled && shadowedGrant(row);
      if (revoke || (remove && strings(launch.value.listed).some(path=>key(path)===key(row.path)))) {
        if (!await changePaths(row,false,remove)) return false;
        if (rowDisabled(row) || !props.custom.includes(row.source)) return false;
        if (!remove && row.enabled===enabled) return true;
      }
      return props.edit(row.source,enabled,remove);
    }
    const hidden=strings(launch.value.hidden).filter(id=>id!==row.source);
    if (row.enabled!==enabled && !await props.edit(row.source,enabled,false)) return false;
    return strings(launch.value.hidden).includes(row.source) ? patch({hidden}) : true;
  }
  if (row.module==='audioOptimization')
    return props.save('audioOptimization',{...props.snapshot.audioOptimization,enabled,removed:false});
  return changePaths(row,enabled,remove);
}
function changePaths(row:Row,enabled:boolean,remove:boolean) {
  const other=(entry:string)=>key(entry)!==key(row.path);
  const original=strings(launch.value.paths);
  const paths=original.filter(other);
  const existing=strings(launch.value.listed);
  if (row.module==='custom' && !remove && !enabled) {
    // Preserve the library label/order and its original path spelling.
    const listed=existing.some(entry=>!other(entry)) ? existing :
      [...existing,original.find(entry=>!other(entry)) ?? row.path];
    return patch({paths,listed});
  }
  const listed=existing.filter(other);
  if (!remove) listed.push(row.path);
  if (enabled && !remove) paths.push(row.path);
  return patch({paths,listed});
}
async function press(event:MouseEvent,row:Row,enabled:boolean,remove=false) {
  if (rowDisabled(row) || !remove && row.visible && enabled===row.enabled && !needsAudio(row) &&
      (enabled || !shadowedGrant(row))) return;
  const accepted=captureKeyFeedbackAction(event);
  const move=remove||adding.value;
  const origin=event.currentTarget;
  if (!await change(row,enabled,remove)) return;
  accepted?.();
  adding.value=false;
  await nextTick();
  if (move && (document.activeElement===origin || document.activeElement===document.body))
    focusGamepadElement(addButton.value??null);
}
watch(()=>props.added,async path=>{
  if (!path) return;
  const row=choices.value.find(item=>key(item.path)===key(path));
  if (row && await change(row,false)) {
    adding.value=false;
    await nextTick();
    focusGamepadElement(addButton.value??null);
  }
},{flush:'post'});
async function commitDelay(value:number) {
  try { if (!delayDisabled.value && bootLaunchDelay(value)!==null && value!==savedDelay.value) await patch({delay:value}); }
  finally { delayDraft.value=undefined; }
}
</script>
<template>
  <div ref="host" class="launch" data-boot-module="softwareLaunch">
    <div class="start" data-gp-slider-draft @gp:slider-edit-start="editingDelay=true"
      @gp:slider-edit-end="editingDelay=false" @gp:slider-edit-cancel="cancelDelay">
      <button type="button" ref="addButton" class="add" :disabled="disabled" :aria-expanded="adding" @click="adding=!adding">＋ 添加应用</button>
      <Dropdown data-field="softwareLaunch.timing" :disabled="disabled" placeholder="请选择启动时机" :model-value="needsTiming?'':String(launch.timing||'scene')" :options="timing" width="100%" aria-label="启动时机" @update:model-value="setTiming"/>
      <Slider data-field="softwareLaunch.delay" :disabled="delayDisabled" :edit-scope="delayScope" label="延迟" unit=" 秒" :min="0" :max="30" :step="1" :model-value="delayDraft??savedDelay??0" :value-text="savedDelay===null && delayDraft===undefined ? '无效' : undefined" @update:model-value="delayDraft=$event" @commit="commitDelay"/>
    </div>
    <p v-if="savedDelay===null && launch.timing!=='manual'" role="status">
      延迟无效，已暂停自动启动。请调整为 0–30 秒，或
      <button type="button" :disabled="delayDisabled" @click="commitDelay(0)">设为 0 秒</button>
    </p>
    <div v-if="adding" class="chooser">
      <button type="button" :disabled="disabled" data-key-feedback-own-cue @click="emit('browse',$event)">添加本地应用</button>
      <button type="button" v-for="row in choices" :key="row.module+row.path" :disabled="disabled" data-key-feedback-own-cue @click="press($event,row,false)">＋ {{launchDisplayName(row)}}</button>
      <button type="button" @click="adding=false;addButton?.focus()">取消</button>
    </div>
    <div v-for="row in visible" :key="typeof row.source==='object'?'custom:'+row.source.id:row.module+row.path" class="app" :data-app-module="row.module">
      <img v-if="row.module==='frameGeneration'" src="@/assets/apps/lossless-scaling.png" alt="">
      <AppIcon v-else :name="row.module==='audioOptimization'?'speaker':row.module==='steamcheat'?'gamepad':'startup'"/>
      <strong :title="row.path||row.name">{{launchDisplayName(row)}}</strong>
      <template v-if="row.duplicate || row.reservedId">
        <span v-if="row.reservedId">编号冲突，已跳过</span>
        <span v-else>路径重复，已跳过（{{row.unknown?'未确认':row.enabled?'原为启动':'原为不启动'}}）</span>
        <button v-if="!row.unknown" type="button" class="remove" :aria-label="'移除'+row.name+(row.enabled?'启动项':'不启动项')" :disabled="disabled" data-key-feedback-own-cue @click="press($event,row,false,true)"><AppIcon name="trash"/></button>
      </template>
      <template v-else-if="row.unknown"><span>配置未确认</span></template>
      <template v-else>
        <button v-if="row.source" type="button" class="play" :aria-label="'立即打开'+row.name" title="立即打开" :disabled="disabled"
          data-key-feedback-own-cue @click="emit('launch',$event,row.path,row.source)"><InlineIcon name="play"/></button>
        <button type="button" v-for="flag in [false,true]" :key="Number(flag)" :aria-pressed="!needsAudio(row) && flag===row.enabled"
          :disabled="rowDisabled(row)||row.missing" data-key-feedback-own-cue @click="press($event,row,flag)">{{flag?'启动':'不启动'}}</button>
        <button v-if="removable(row)" type="button" class="remove" :aria-label="'移除'+row.name" :disabled="disabled" data-key-feedback-own-cue @click="press($event,row,false,true)"><AppIcon name="trash"/></button>
      </template>
    </div>
    <p v-if="!visible.length">还没有启动应用</p>
  </div>
</template>
<style scoped>
.launch{display:grid;gap:7px;font-size:14px;min-width:0;grid-template-columns:minmax(0,1fr)}
.start,.app,.chooser{display:flex;align-items:center;gap:6px;min-width:0}
.start{gap:10px;padding-bottom:10px;border-bottom:1px solid #ffffff18}
.start :deep(.dd){flex:0 1 128px;min-width:0}
.start :deep(.dd-trigger){min-height:35px;font-size:14px}
.start :deep(.slider){padding:0;margin:0;min-width:0;flex:1}
.start :deep(.slider-head){margin:0;line-height:1.25}
.start :deep(.slider-label),.start :deep(.slider-val){font-size:14px}
button{font:inherit;font-weight:550;border:1px solid #304155;color:var(--text);display:flex;align-items:center;justify-content:center;cursor:pointer;background:#1c2939;border-radius:7px;min-height:34px;padding:4px 9px;white-space:nowrap}
button:enabled:hover,button[aria-pressed=true]{background:#183950;color:#70c9ff;border-color:var(--accent)}
button:disabled{opacity:.5;cursor:default}
button.add{color:#06192a;background:var(--accent);font-weight:700}
.chooser{flex-wrap:wrap}
.chooser button{max-width:100%;overflow:hidden;text-overflow:ellipsis}
.app{min-height:var(--startup-row-height,47px);border-radius:8px;background:#101924;padding:7px 8px}
.app>strong{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.app>.app-icon,.app>img{width:22px;height:22px;color:var(--accent);margin-right:3px}
.app button{flex:0 0 66px}
.app .remove,.app .play{background:transparent;color:#bccadc;border-color:transparent;padding:0;flex-basis:33px}
.app .play{color:var(--accent)}
.app .remove:enabled:hover{color:#ff8f8f}
@container (max-width:370px){.app{gap:3px;padding-inline:4px}.app button{flex-basis:auto;padding-inline:5px}.app .play,.app .remove{flex-basis:28px}.start{display:grid;grid-template-columns:1fr 1.2fr}.start :deep(.slider){grid-column:1/-1}}
</style>
