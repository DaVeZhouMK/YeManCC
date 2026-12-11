<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import RadialWheel from '@/components/RadialWheel.vue';
import RadialLevelPreview from '@/components/RadialLevelPreview.vue';
import { ACTIONS, defaultRadialSettings } from '@/radial/model';
import { isRadialLevelAction, RADIAL_LEVELS, type RadialLevelAction, type RadialLevelValues } from '@/radial/levels';

const items = defaultRadialSettings().pages[0].items.map((item,index)=>index===0 ?
  { id:'volume', label:'系统音量', action:'system.volume' as const, enabled:true } : index===4 ?
  { id:'brightness', label:'屏幕亮度', action:'display.brightness' as const, enabled:true } : {...item,enabled:false});
const choices = ACTIONS.filter(action=>isRadialLevelAction(action.value));
const action = ref<RadialLevelAction>('system.volume'), wheel = ref<InstanceType<typeof RadialWheel>|null>(null);
const levels = ref<RadialLevelValues>({'system.volume':64,'display.brightness':42});
const status = ref(''), commits = ref(0);
const gamepadConnected = ref(false);
function select(next: string) { if(isRadialLevelAction(next))action.value=next; }
function openDial(which: RadialLevelAction) {
  status.value='';wheel.value?.back();
  wheel.value?.gamepad({lx:which==='system.volume'?1:-1,ly:0});wheel.value?.gamepad({action:'accept'});
}
function apply(id:string,value?:number){
  const action=items.find(item=>item.id===id)?.action;
  if(!isRadialLevelAction(action)||value===undefined)return;
  levels.value={...levels.value,[action]:value};commits.value++;
  status.value=`模拟应用：${RADIAL_LEVELS[action].label} ${value}%`;
}
let frame=0, buttons:boolean[]=[], priorAxis=0, latched=false, direction=0, directionStart=0, directionLast=0;
function tick(){
  const pad=navigator.getGamepads?.().find(pad=>pad&&pad.mapping==='standard');
  gamepadConnected.value=!!pad;
  if(pad){
    const down=(index:number)=>pad.buttons[index]?.pressed===true;
    const hit=(index:number)=>down(index)&&!buttons[index];
    const x=Number(down(15))-Number(down(14)),now=performance.now();
    if(hit(1)){wheel.value?.gamepad({action:'back'});direction=0;}
    else if(x!==direction){
      if(x){directionStart=directionLast=now;wheel.value?.gamepad({action:'direction',phase:'down',x,y:0,heldMs:0});}
      else wheel.value?.gamepad({action:'direction',phase:'release',x:direction,y:0,heldMs:now-directionStart});
      direction=x;
    }else if(x&&now-directionLast>=100){
      directionLast=now;wheel.value?.gamepad({action:'direction',phase:'hold',x,y:0,heldMs:now-directionStart});
    }
    if(hit(6))wheel.value?.gamepad({action:'value-down'});
    if(hit(7))wheel.value?.gamepad({action:'value-up'});
    if(hit(0))wheel.value?.gamepad({action:'accept'});
    const axis=pad.axes[0]??0;
    if(Math.abs(axis)<.2)latched=false;
    if(!latched&&Math.abs(axis)>.65){
      latched=true;
      wheel.value?.gamepad({lx:Math.sign(axis),ly:0});
    }else if(!latched&&Math.abs(priorAxis)>=.2)wheel.value?.gamepad({lx:0,ly:0});
    priorAxis=axis;buttons=pad.buttons.map(button=>button.pressed);
  }else {buttons=[];priorAxis=0;latched=false;if(direction){direction=0;wheel.value?.gamepad({action:'direction-cancel'});}}
  frame=requestAnimationFrame(tick);
}
const padStatus=computed(()=>gamepadConnected.value?'手柄已连接 · A 应用 / B 返回':'可用方向键模拟手柄，Enter 确认，Esc 返回');
onMounted(()=>{openDial('display.brightness');frame=requestAnimationFrame(tick);});
onBeforeUnmount(()=>cancelAnimationFrame(frame));
</script>

<template>
  <main class="preview-layout">
    <header><div class="brand">YMCC <span>转盘控件预览</span></div><p>沿弧拖动，或用手柄微调。仅演示，不写入 Windows 或 YMCC 设置。</p></header>
    <div class="preview-columns">
      <section class="editor-card">
        <div class="section-title"><b>编辑菜单</b><span>功能选项</span></div>
        <div class="function-options"><button v-for="choice in choices" :key="choice.value" :aria-pressed="action===choice.value" @click="select(choice.value)">{{choice.label}}</button></div>
        <RadialLevelPreview :action="action" />
        <p>编辑时先试手感。模拟值与右侧转盘分开。</p>
      </section>
      <section class="wheel-card">
        <div class="section-title"><b>转盘</b><span>{{padStatus}}</span></div>
        <div class="preview-wheel">
          <RadialWheel ref="wheel" tabindex="0" aria-label="交互转盘" :items="items" :levels="levels" :status="status" @execute="apply" @close="status=''" />
        </div>
        <output hidden data-preview-commits>{{commits}}</output>
      </section>
    </div>
  </main>
</template>

<style>
* { box-sizing:border-box; }
body { margin:0; color:#ebf4ff; background:#0b1522; font:14px/1.45 'Segoe UI','Microsoft YaHei',sans-serif; --text:#ebf4ff;--text-dim:#a3b9cd;--accent:#80d4ff; }
.preview-layout { width:min(960px,100%);margin:0 auto;padding:20px; }
.preview-layout header { margin-bottom:16px; }
.brand { font-size:25px;font-weight:700;letter-spacing:.015em; }
.brand span{color:#9bdcff;font-size:20px;margin-left:8px; }
.preview-layout p { margin:4px 0 0;color:#a3b9cd; }
.preview-columns { display:grid;grid-template-columns:minmax(250px,300px) minmax(0,1fr);align-items:start;gap:16px; }
.editor-card,.wheel-card { border:1px solid #29455e;background:#132233;border-radius:16px;padding:16px; }
.section-title { display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px; }
.section-title b { font-size:16px; }.section-title span { color:#a3b9cd;font-size:12px; }
.function-options { display:grid;gap:8px;grid-template-columns:1fr 1fr; }
.function-options button { cursor:pointer;border:1px solid #4b6681;color:#eaf5ff;border-radius:8px;background:#1a3248;min-height:40px; }
.function-options button[aria-pressed=true] { background:#24546c;border-color:#75d8ff; }
.preview-wheel { width:min(496px,100%);margin:auto;outline-offset:3px; }
.preview-wheel > .radial-wheel { width:100%;outline-offset:3px; }
@media(max-width:710px){.preview-columns{grid-template-columns:1fr}.editor-card{width:100%}.editor-card .level-preview{max-width:280px}.preview-layout{padding:12px}}
</style>
