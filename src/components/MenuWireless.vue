<script setup lang="ts">
import {ref,computed,onMounted,onBeforeUnmount} from 'vue'
import {uiText} from '@/locale/render'
import {captureKeyFeedbackAction} from '@/bridge/keyFeedback'
import MenuBubble from './MenuBubble.vue'
import {radioRequest,type RadioAction,type RadioKind,type RadioView,type RadioItem} from '@/bridge/gameMenuTools'
const props=defineProps<{kind:RadioKind}>()
const wifi=props.kind==='wifi',name=wifi?'Wi-Fi':'蓝牙'
const view=ref<RadioView>(),busy=ref(false),error=ref(''),confirmOff=ref(false),bubble=ref<InstanceType<typeof MenuBubble>>()
const list=ref<RadioItem[]>([])
const listing=ref(false),listed=ref(false)
const detail=computed(()=>{
 if(busy.value)return '读取中…'
 if(error.value)return '状态待确认'
 if(!view.value)return '不可用'
 if(!view.value.enabled)return '已关闭'
 if(wifi)return view.value.label||'未连接'
 const count=list.value.filter(v=>v.connected).length
 return count?count+' 台已连接':'已开启'
})
const caption=computed(()=>wifi&&!busy.value&&!error.value&&view.value?.enabled&&view.value.label ? view.value.label : uiText(detail.value))
const status=computed(()=>{
 if(error.value)return uiText(error.value)
 if(listing.value)return uiText(wifi?'正在扫描 Wi-Fi…':'正在搜索蓝牙设备…')
 if(!busy.value&&view.value?.enabled&&listed.value){
  if(!list.value.length)return uiText(wifi?'未发现 Wi-Fi 网络':'未发现蓝牙设备')
  if(view.value.cached)return uiText('扫描未完成，显示上次结果')
 }
 return caption.value
})
let alive=true,epoch=0
async function request(op:RadioAction,id?:string,accepted?:()=>void){
 const desired=!view.value?.enabled
 const ticket=++epoch
 const current=()=>alive&&ticket===epoch
 busy.value=true;listing.value=op==='list';error.value=''
 try{
  const result=await radioRequest(props.kind,op,{id,enabled:!view.value?.enabled},undefined,current)
  if(!current())return
  if(op==='power'&&result.enabled===desired)accepted?.()
  if(op==='settings')return
  if(['connect','disconnect','pair'].includes(op))return void request('list')
  view.value=result;list.value=result.items??[];listed.value=op==='list'
 }catch(e){
  if(current()){
   error.value=(e as Error).message||'操作未确认'
   if(op==='list'){list.value=[];listed.value=false}
  }
 }
 finally{if(current()){busy.value=false;listing.value=false}}
}
function switchPower(e:MouseEvent,toggle:(e:MouseEvent)=>void,opened:boolean){
 if(busy.value)return
 if(!view.value){void request('state');return}
 if(!wifi&&view.value.enabled){
  confirmOff.value=true
  if(!opened)toggle(e)
  else bubble.value?.focus()
  return
 }
 bubble.value?.close(false)
 void request('power',undefined,captureKeyFeedbackAction(e,view.value.enabled?'ToggleOff':'ToggleOn'))
}
function select(item:RadioItem){
 void request(wifi?item.connected?'disconnect':'connect':item.paired?'settings':'pair',item.id)
}
onMounted(()=>void request('state'))
onBeforeUnmount(()=>{alive=false})
</script>
<template>
<MenuBubble ref="bubble" class="wireless" :label="name" right @show="!confirmOff&&!listing&&(!busy||!view)&&request('list')" @hide="confirmOff=false">
 <template #entry="{open,toggle}">
  <button type="button" class="radio-power" role="switch" :aria-label="name+' 开关'" :aria-checked="view?.enabled" :aria-busy="busy" @click="switchPower($event,toggle,open)">
   <svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="wifi" d="M2 8q10-9 20 0M5 12q7-6.6 14 0M8.5 16q3.5-3.4 7 0M12 20v-.3"/><path v-else d="m6 6 12 12-6 4V2l6 4L6 18"/><g v-if="view?.enabled===false"><path d="M3 21 21 3" stroke="#1b2531" stroke-width="5"/><path d="M3 21 21 3" stroke="#ff858b" stroke-width="2.6"/></g></svg>
  </button>
  <button class="radio-label" data-key-feedback-own-cue :aria-expanded="open" type="button" @click="toggle"><strong>{{name}}</strong><small v-text="caption"/></button>
 </template>
 <template #default="{close}">
  <template v-if="confirmOff">
   <span>关闭蓝牙会断开手柄等设备</span>
   <button @click="close()">取消</button>
   <button @click="close();request('power')">关闭蓝牙</button>
  </template>
  <template v-else>
   <small class="radio-status" role="status" v-text="status"/>
   <button @click="!busy&&request('list')" :aria-disabled="busy">刷新列表</button>
   <button v-for="item in list" :key="item.id" :disabled="busy" @click="select(item)"><span v-text="item.name"/><small>{{wifi?(item.connected?'断开':'连接'):item.connected?'已连接':item.paired?'管理':'配对'}}</small></button>
   <button :disabled="busy" @click="request('settings')">{{wifi?'系统网络列表':'系统蓝牙设置'}}</button>
  </template>
 </template>
</MenuBubble>
</template>
<style scoped>
.wireless{background:var(--console-surface-alt);border-radius:8px;border:1px solid var(--console-line)}
.wireless :deep(.radio-status){white-space:normal;overflow-wrap:anywhere;max-width:100%}
.radio-power,.radio-label{display:grid;align-content:center;color:var(--text);border:none;background:none;cursor:pointer}
.radio-power{place-items:center;width:41px;flex:none;border-radius:7px 0 0 7px;border-right:1px solid var(--console-line)}
.radio-power[aria-checked=true]{background:color-mix(in srgb,var(--accent) 19%,transparent);color:var(--accent)}
.radio-power svg{width:21px;height:21px;stroke:currentColor;fill:none;stroke-linecap:round;stroke-linejoin:round;stroke-width:2}
.radio-label{flex:1;min-width:0;padding:3px 9px;text-align:left;border-radius:0 7px 7px 0;font-size:13px}
.radio-label small{font-size:11px;color:var(--text-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.radio-power[aria-checked=false]+.radio-label small{color:#ff9ca2}
</style>
