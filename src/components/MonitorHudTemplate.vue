<script setup lang="ts">
import { computed, ref, shallowRef, onMounted, onActivated, onDeactivated, onUnmounted, watch, nextTick } from 'vue';
import MonitorWaveScroll from './MonitorWaveScroll.vue';
import MonitorSteamOs from './MonitorSteamOs.vue';
import MonitorBatteryPlug from './MonitorBatteryPlug.vue';
import MonitorRtssClassic from './MonitorRtssClassic.vue';
import { instrumentCopy, instrumentPaths, instrumentReading, instrumentSections, instrumentSkin } from '@/bridge/monitorHudInstruments';
import { monitorLocale } from '@/locale/render';
import { createHudFpsVisibilityGate } from '@/bridge/monitorHudFpsVisibility';
import { coreTileLayout, coreTileUsage } from '@/bridge/monitorCoreTiles';
import { HUD_METRICS, HUD_PERCENT_GRAPHS, hudBaseLayout, hudPlugVisible, hudFontFamily, hudPercentValue, hudTemperatureWarning, hudMetricDigitSlots, hudTextScale, HUD_VALUE_SCALE_MAX, hudMetricAvailable, hudVisibleFields, sameHudFields, sameHudRenderData, percentBar, type HudMetricId, type HudAppearance, type HudMetricToggles, type HudData } from '@/bridge/monitorHudModel';
import { displayWave, isDisplayWave, isPmFpsSource, createFrameTimeCurveCache, isLosslessFpsSource } from '@/bridge/monitorFrameTime';
import { HUD_TIFA_UNDERLAY } from '@/bridge/monitorHudUnderlayDemo';
import { HUD_AC8_UNDERLAY } from '@/bridge/monitorHudUnderlayAc8';
const props = defineProps<{ appearance: HudAppearance; fields: HudMetricToggles; data: HudData; viewportWidth?:number; fitSingleRow?: boolean }>();
const emit = defineEmits<{ (event: 'layout'): void }>();
const fpsReady = ref(false);
const fpsGate = createHudFpsVisibilityGate({ now: () => Date.now(), emit: ready => { fpsReady.value = ready; },
  setTimer: (fn, ms) => window.setTimeout(fn, ms), clearTimer: id => window.clearTimeout(id as number) });
watch(() => props.data, data => fpsGate.accept(data), { immediate: true, flush: 'sync' });
onActivated(() => fpsGate.accept(props.data));
onDeactivated(() => fpsGate.reset());
onUnmounted(() => fpsGate.dispose());
// Remember occupied slots only, never the data. A dropped packet must not
// remove rows or make the rest of the panel jump while FPS is recovering.
const reservedFrameSlots = shallowRef<Partial<HudMetricToggles>>({});
watch([()=>props.appearance.layout,()=>props.data.hardwareSession,()=>props.fields.fps1,
  ()=>props.fields.frametime,()=>props.fields.frametimeGraph],()=>{reservedFrameSlots.value={};},{flush:'sync'});
watch([fpsReady,()=>props.data,()=>props.fields,()=>props.appearance.layout],()=>{
  if(!fpsReady.value || !hudMetricAvailable(props.data,'fps'))return;
  for(const id of ['fps1','frametime','frametimeGraph'] as const){
    if(props.fields[id] && !reservedFrameSlots.value[id] && hudMetricAvailable(props.data,id))
      reservedFrameSlots.value={...reservedFrameSlots.value,[id]:true};
  }
},{immediate:true,flush:'sync'});
const visibleFields = computed<HudMetricToggles>((previous) => {
  // Keep the selected FPS shell; dependent statistics still require genuine FPS.
  const next = hudVisibleFields(props.fields, props.data, props.appearance.hideUnavailable === true, fpsReady.value);
  for(const id of ['fps1','frametime','frametimeGraph'] as const)
    if(props.fields[id] && reservedFrameSlots.value[id])next[id]=true;
  // Fully evaluate availability before reusing the previous value so Vue keeps
  // complete dependencies while stable availability avoids group/layout work.
  return previous && sameHudFields(previous, next) ? previous : next;
});
const fpsValid = computed(() => fpsReady.value && hudMetricAvailable(props.data, 'fps'));
// Render-only freeze. Never renew an FPS proof, sample a curve from it,
// or send the retained text back through the shared snapshot/controls.
const digitLifetimeMs=5000;
type Digits={target:string;source:string;at:number;fps:string;low:string;frame:{text:string;unit:string};wave:{paths:readonly string[];ticks:string}};
let lastDigits:Digits|undefined;
const held=shallowRef<Digits>();
let digitTimer:number|undefined;
function resetDigits(){
  if(digitTimer!==undefined)window.clearTimeout(digitTimer);
  digitTimer=undefined;lastDigits=undefined;held.value=undefined;
}
onDeactivated(resetDigits);
onUnmounted(resetDigits);
const losslessFps = computed(() => isLosslessFpsSource(fpsValid.value?props.data.fpsSource:held.value?.source));
// Keep proof admission above live; only the render-read immutable view may stay stable.
// Full signatures keep direct reactive previews and all appearance switches live.
const renderAppearance = computed(() => JSON.stringify(props.appearance));
const renderFields = computed(() => JSON.stringify(props.fields));
const renderData = computed<HudData>((previous) => {
  const next = props.data;
  return previous && sameHudRenderData(previous, next, props.fields) ? previous : next;
});
const cachedFrameCurve = createFrameTimeCurveCache();
const classicFrameCurve = createFrameTimeCurveCache(true);
const liveWave = computed(() => {
  const d=renderData.value;
  if(!visibleFields.value.frametimeGraph || !fpsValid.value || !(Number(d.values.fps)>0))return {paths:[],ticks:''};
  if(isDisplayWave(d.fpsSource))return displayWave(d.frameTimes,d.frameKinds);
  return {paths:(props.appearance.layout==='rtssClassic'?classicFrameCurve:cachedFrameCurve)(d.frameTimes),ticks:''};
});
watch([()=>props.data,fpsReady,()=>props.appearance.language],()=>{
  const d=props.data,at=d.fpsObservedAt,now=Date.now();
  if(d.source!=='ymcc-uniform'||!d.digitTarget||!d.digitTarget.startsWith(d.hardwareSession+'|')||
     (d.fpsTarget!==undefined && d.fpsTarget!==d.digitTarget)){resetDigits();return;}
  if(fpsValid.value && isPmFpsSource(d.fpsSource) && d.fpsSource && d.fpsTarget===d.digitTarget &&
     at!==undefined && at<=now && d.freshUntil?.fps===at+2500 && now<at+2500){
    resetDigits();
    const lang=props.appearance.language==='follow'?monitorLocale():props.appearance.language??'en';
    lastDigits={target:d.digitTarget,source:d.fpsSource,at,fps:instrumentReading(d,'fps',lang).text,
      low:instrumentReading(d,'fps1',lang).text,frame:instrumentReading(d,'frametime',lang),wave:liveWave.value};
    return;
  }
  const saved=lastDigits;
  if(!saved || saved.target!==d.digitTarget || (d.fpsSource!==undefined && d.fpsSource!==saved.source) ||
    (d.values.fps!=null && (at!==saved.at || typeof d.values.fps!=='number' || !Number.isFinite(d.values.fps) || d.values.fps<1)) ||
    now<saved.at || now>=saved.at+digitLifetimeMs){resetDigits();return;}
  if(held.value===saved)return;
  held.value=saved;
  digitTimer=window.setTimeout(()=>{if(held.value===saved)resetDigits();},saved.at+digitLifetimeMs-now);
},{immediate:true});
// A held plot is the last rendered geometry, not a repeated sample.
const waveform=computed(()=>held.value && props.fields.frametimeGraph ? held.value.wave : liveWave.value);
const framePaths=computed(()=>waveform.value.paths);
const graphVisible = computed(() => framePaths.value.length > 0 || !!(props.fields.frametimeGraph && reservedFrameSlots.value.frametimeGraph));
const emptyHidden = computed(() => props.appearance.hideUnavailable === true && !groups.value.length);
// The HUD language is pinned unless the player explicitly selects Follow.
const language = computed(() => props.appearance.language==='follow' ? monitorLocale() : props.appearance.language ?? 'en');
const copy = computed(() => instrumentCopy[language.value]);
const skin = computed(() => instrumentSkin(props.appearance.layout));
const baseLayout = computed(() => hudBaseLayout(props.appearance.layout));
const singleRow = computed(() => baseLayout.value === 'singleRow');
const vertical = computed(() => baseLayout.value === 'verticalLedger');
const capsule = computed(() => baseLayout.value === 'capsule');
const plugged = computed(() => hudPlugVisible(renderData.value,props.fields));
const acFooter = computed(() => plugged.value && props.fields.batteryTime);
const groups = computed(() => instrumentSections(props.appearance.layout, visibleFields.value, graphVisible.value, acFooter.value));
const compact = computed(() => capsule.value && HUD_METRICS.filter(m=>props.fields[m.id]).length <= 6);
const underlaySource = computed(() => props.appearance.underlay === 'tifa' ? HUD_TIFA_UNDERLAY :
  props.appearance.underlay === 'ac8-pink' ? HUD_AC8_UNDERLAY :
  props.appearance.underlay === 'custom' ? props.appearance.underlayImage || '' :
  props.appearance.underlay === 'game-logo' ? renderData.value.gameLogo || '' : '');
const fpsEmphasis = computed(() => props.appearance.fpsEmphasis !== false);
const fpsLabel = computed(() => losslessFps.value ? copy.value.generated : copy.value.fps);
const readings = computed(() => {
  const values:Partial<Record<HudMetricId,ReturnType<typeof instrumentReading>>> = {};
  for(const m of HUD_METRICS) {
    if(visibleFields.value[m.id] && m.id!=='cpuCores' && m.id!=='frametimeGraph' && !m.id.endsWith('Bar') &&
       (m.id!=='fps' || fpsValid.value))values[m.id]=!fpsValid.value && (m.id==='fps1'||m.id==='frametime')
         ? (m.id==='frametime' && held.value ? held.value.frame : {text:held.value?.low??'—',unit:''}) : instrumentReading(renderData.value,m.id,language.value);
  }
  return values;
});
// Exactly one plug per panel, even when both the number and meter are on.
const inlinePlug = computed(() => !plugged.value || acFooter.value ? null :
  visibleFields.value.batteryPercent || visibleFields.value.batteryBar ? 'batteryPercent' : 'batteryPower');
function device(key:'cpu'|'gpu') {
  const name = key==='cpu' ? props.appearance.showCpuName && renderData.value.cpuName :
    props.appearance.showGpuName && renderData.value.gpuName;
  return name || copy.value[key];
}
function caption(id:HudMetricId) {
  if(id==='batteryPower') {
    const value=renderData.value.values.batteryPower;
    if(typeof value==='number' && !renderData.value.stale && Number.isFinite(value) && value!==0)
      return value>0 ? copy.value.charge : copy.value.drain;
  }
  return copy.value[id as keyof typeof copy.value];
}
function showCaption(id: HudMetricId, kind:string) {
  if(kind==='gauge')return false;
  if(kind==='head')return vertical.value;
  if(id==='batteryPercent' || id==='frametime')return vertical.value;
  if(id==='batteryPower')return !singleRow.value;
  if(id==='batteryTime')return !(singleRow.value && skin.value==='blue');
  return id!=='clock';
}
function isHot(id:HudMetricId){
  return (id==='cpuTemp'||id==='gpuTemp') && hudTemperatureWarning(renderData.value,id);
}
function numberSlots(id:HudMetricId) {
  if(id==='frametime')return language.value==='ja'?6:4;
  if(id==='fpsLimit')return 3;
  if(id==='batteryTime')return 5;
  return hudMetricDigitSlots(id);
}

// A visible percentage is validated once per reactive data/field update.
// Meter state, width, alerts and battery text share that same zero/null result.
// Keep this lazy: a minimal FPS/power/temperature HUD computes no percentages.
const percentValues = computed<Record<string, number | null>>(() => {
  const values: Record<string, number | null> = {};
  for (const graph of HUD_PERCENT_GRAPHS) {
    if (visibleFields.value[graph.id] || (graph.value === 'batteryPercent' && visibleFields.value.batteryPercent)) {
      values[graph.value] = hudPercentValue(renderData.value, graph.value);
    }
  }
  return values;
});
function percentGraphAlert(id: string) {
  if (id !== 'ramUsage' && id !== 'vramUsage' && id !== 'batteryPercent') return undefined;
  const value = percentValues.value[id] ?? null;
  if (value === null) return undefined;
  if (id === 'batteryPercent') {
    if (value <= 10) return 'warning';
    return value >= 20 && value <= 30 ? 'caution' : undefined;
  }
  if (value >= 95) return 'warning';
  return value >= 80 && value <= 85 ? 'caution' : undefined;
}
const board = ref<HTMLElement | null>(null);
const singleRowScaleLimit = ref(Infinity);
const fitSingleRow = computed(() => singleRow.value && props.fitSingleRow);
const underlayBounds = ref<{width:number;height:number} | null>(null);
let underlayObserver: ResizeObserver | null = null;
// Explicit logical pixel bounds avoid a stale percentage-sized image in a
// transparent native surface after data auto-hide, packing or FPS resizing.
function refreshUnderlayBounds() {
  const el=board.value, win=el?.ownerDocument.defaultView;
  if (!el || !win || !underlaySource.value || emptyHidden.value) return;
  const style=win.getComputedStyle(el), width=parseFloat(style.width), height=parseFloat(style.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width<=0 || height<=0) return;
  const old=underlayBounds.value;
  if (!old || Math.abs(old.width-width)>.01 || Math.abs(old.height-height)>.01) underlayBounds.value={width,height};
}
const underlayStyle = computed(() => underlayBounds.value ? {width:underlayBounds.value.width+'px',height:underlayBounds.value.height+'px'} : {});
function reconnectUnderlay() {
  underlayObserver?.disconnect();underlayObserver=null;underlayBounds.value=null;
  const el=board.value,win=el?.ownerDocument.defaultView;
  if (!el || !win || !underlaySource.value || emptyHidden.value) return;
  if (win.ResizeObserver) { underlayObserver=new win.ResizeObserver(refreshUnderlayBounds);underlayObserver.observe(el); }
  refreshUnderlayBounds();
}
onMounted(reconnectUnderlay);
watch(() => [underlaySource.value,emptyHidden.value], () => {void nextTick(reconnectUnderlay);});
onUnmounted(() => {underlayObserver?.disconnect();underlayObserver=null;});

// Only non-native carriers without an explicit viewport need a local width fit.
// Observe geometry changes, never install a polling loop on monitor readings.
let fitObserver:ResizeObserver|null=null;
let fitFrame:number|null=null, fitWindow:Window|null=null;
function disconnectFit() {
  fitObserver?.disconnect();fitObserver=null;
  if(fitFrame!==null)fitWindow?.cancelAnimationFrame(fitFrame);
  fitFrame=null;fitWindow=null;
}
function connectFit() {
  disconnectFit();
  singleRowScaleLimit.value=Infinity;
  const el=board.value, win=el?.ownerDocument.defaultView;
  let parent=el?.parentElement;
  if(parent?.hasAttribute('data-hud-footprint'))parent=parent.parentElement;
  if(!fitSingleRow.value || !parent || !win || !el)return;
  fitWindow=win;
  const fit=()=>{
    fitFrame=null;
    const outer=win.getComputedStyle(parent);
    const available=parent.clientWidth-parseFloat(outer.paddingLeft)-parseFloat(outer.paddingRight)-8;
    const width=parseFloat(win.getComputedStyle(el).width);
    if(available<=0 || !(width>0))return;
    const next=Math.floor(available/width*1000)/1000;
    if(next>0 && (Math.abs(next-singleRowScaleLimit.value)*width>8 || el.getBoundingClientRect().width>available+8)){
      singleRowScaleLimit.value=next;
      void nextTick(()=>{if(board.value===el)emit('layout');});
    }
  };
  if(win.ResizeObserver){
    fitObserver=new win.ResizeObserver(()=>{if(fitFrame===null)fitFrame=win.requestAnimationFrame(fit);});
    fitObserver.observe(el);fitObserver.observe(parent);
  }
  fit();
}
onMounted(connectFit);
watch([fitSingleRow,board],connectFit,{flush:'post'});
onUnmounted(disconnectFit);

const textScale = computed(()=>hudTextScale(props.appearance.textScale,1.2));
function metricScale(id: string) { return hudTextScale(props.appearance.valueScales?.[id as HudMetricId],1,HUD_VALUE_SCALE_MAX); }
type HudStyle = Record<string, string | number | undefined>;
function splitHudStyle(input: HudStyle) {
  const vars: HudStyle = {}, css: HudStyle = {};
  for (const name in input) (name.startsWith('--') ? vars : css)[name] = input[name];
  return { css, vars };
}
function patchHudVars(el: HTMLElement, { value, oldValue }: { value: HudStyle; oldValue?: HudStyle | null }) {
  if (value === oldValue) return;
  if (oldValue) for (const name in oldValue) if (!(name in value)) el.style.removeProperty(name);
  for (const name in value) {
    if (value[name] === oldValue?.[name]) continue;
    el.style.setProperty(name, String(value[name] ?? ''));
  }
}
const vHudVars = { beforeMount: patchHudVars, beforeUpdate: patchHudVars };

const boardStyle = computed(() => {
  const a=props.appearance;
  const system=!a.font || a.font==='system';
  const family=system && language.value==='ja' ? '"Yu Gothic UI",Meiryo,"Microsoft YaHei",sans-serif' : hudFontFamily(a.font);
  const digits=system ? 'Bahnschrift,'+family : family;
  const customFps=a.fpsFont && a.fpsFont!=='inherit';
  const seven=skin.value==='red' && !customFps && system;
  const mincho=language.value==='ja'?'"YMCC HUD Mincho JP","YMCC Mincho JP","Yu Mincho"':'"YMCC HUD Mincho SC","YMCC Mincho SC","Microsoft YaHei"';
  const labels=skin.value==='red' && system ? language.value==='en'?digits:mincho+',serif' : family;
  return splitHudStyle({
    ...(emptyHidden.value ? {width:'1px',minWidth:'0',minHeight:'0',height:'1px',padding:'0',visibility:'hidden'} : {}),
    fontSize: '14px', fontFamily: family, zoom: fitSingleRow.value ? Math.min(a.scale,singleRowScaleLimit.value) : a.scale,
    '--hud-digits': digits, '--hud-labels':labels,
    '--hud-fps-font':customFps ? hudFontFamily(a.fpsFont) : seven ? '"YMCC Seven",'+digits : digits,
    '--hud-fps-weight':seven?400:skin.value==='gold'?800:700,
    '--hud-fps-factor':metricScale('fps')*(fpsEmphasis.value?1:.62),
    '--hud-text-scale':textScale.value/1.2, '--hud-gap': a.gap + 'px', '--hud-radius': a.radius+'px',
    '--hud-opacity':a.opacity, '--hud-image-opacity':a.underlayOpacity??.28,
    filter:a.saturation===1?'none':'saturate('+a.saturation+')',
  });
});

const coreValues = computed(() => !visibleFields.value.cpuCores ? [] : coreTileUsage(renderData.value.coreUsage, renderData.value.stale));
const coreLayout = computed(() => coreTileLayout(coreValues.value.length));
// # means array position only, not an invented physical-core identity.
const coreLabel = (i: number) => renderData.value.coreLabels?.[i] || '#' + (i + 1);

// Reserve the last genuine frame section footprint while its dependent values
// disappear. A lost producer cannot collapse A's frame section or repack the HUD.
const fpsShell=shallowRef({width:0,height:0});
// The bar already stretches to its tallest visible group. Reserve only the
// width on that axis so a long reading cannot ratchet the height upward.
const fpsShellStyle=computed(()=>props.fields.fps&&fpsShell.value.width>0?{
  minWidth:fpsShell.value.width+'px',
  minHeight:singleRow.value?undefined:fpsShell.value.height+'px',
}:undefined);
let fpsShellObserver:ResizeObserver|null=null;
function connectFpsShell(){
  fpsShellObserver?.disconnect();fpsShellObserver=null;
  const el=board.value?.querySelector<HTMLElement>('[data-hud-group="帧率"]'),win=el?.ownerDocument.defaultView;
  if(!el||!win||!props.fields.fps)return;
  const capture=()=>{if(!fpsValid.value)return;const style=win.getComputedStyle(el);const width=parseFloat(style.width),height=parseFloat(style.height);if(!Number.isFinite(width)||!Number.isFinite(height))return;const before=fpsShell.value;if(width>before.width+.1||height>before.height+.1)fpsShell.value={width:Math.max(before.width,width),height:Math.max(before.height,height)};};
  if(win.ResizeObserver){fpsShellObserver=new win.ResizeObserver(capture);fpsShellObserver.observe(el);}capture();
}
onMounted(connectFpsShell);
watch(()=>JSON.stringify([language.value,props.appearance.layout,props.appearance.font,props.appearance.fpsFont,props.appearance.scale,props.appearance.textScale,props.appearance.valueScales,props.appearance.gap,props.appearance.fpsEmphasis,props.fields]),()=>{fpsShell.value={width:0,height:0};void nextTick(connectFpsShell);});
watch(()=>fpsValid.value,()=>{void nextTick(connectFpsShell);});
onUnmounted(()=>{fpsShellObserver?.disconnect();fpsShellObserver=null;});

</script>
<template>
  <MonitorSteamOs :held="held" :language="language" :backdrop="appearance.steamBackdrop" v-if="appearance.layout==='steamOs'" :viewport-width="viewportWidth" :data="renderData" :fps-valid="fpsValid" :lossless-fps="losslessFps" :paths="framePaths" :scale="appearance.scale" />
  <MonitorRtssClassic :held="held" :ticks="waveform.ticks" :language="language" :backdrop="appearance.retroBackdrop" v-else-if="appearance.layout==='rtssClassic'" :data="renderData" :fps-valid="fpsValid" :lossless-fps="losslessFps" :paths="framePaths" :scale="appearance.scale" />
  <div v-else ref="board" data-monitor-hud="ymcc" :data-hud-layout="appearance.layout"
    v-memo="[sameHudRenderData(renderData,renderData,fields)?renderData:{},renderAppearance,renderFields,language,fpsValid,held,visibleFields,framePaths,boardStyle,fpsShell,underlayBounds]"
    class="ymcc-hud" :class="['ymcc-hud--'+baseLayout, 'skin-'+skin, {
      'hud-wide':singleRow, 'hud-tall':vertical, 'hud-pill':capsule, 'hud-compact':compact,
      'hud-stacked':singleRow && skin!=='blue', 'hud-has-fps':visibleFields.fps,
      'ymcc-hud--image-underlay':!!underlaySource && !emptyHidden
    }]" :lang="language" :style="boardStyle.css" v-hud-vars="boardStyle.vars">
    <div class="hud-plate" aria-hidden="true"></div>
    <img v-if="underlaySource && !emptyHidden" class="hud-image-underlay" :src="underlaySource" :style="underlayStyle"
      @load="refreshUnderlayBounds" alt="" aria-hidden="true" draggable="false" decoding="async" />
    <div v-if="!groups.length && !emptyHidden" class="hud-empty" v-text="copy.empty"></div>
    <section v-for="group in groups" :key="group.key" class="hud-group" :class="'hud-'+group.key"
      :data-hud-group="group.group" :data-hud-section="group.key" :style="group.key==='frame'?fpsShellStyle:undefined">
      <div v-for="row in group.rows" :key="row.kind+':'+(row.cells[0]?.id??'')" class="hud-row"
        :class="'hud-row-'+row.kind" :style="row.kind==='head'?{'--hud-head-count':Math.max(1,row.cells.length)}:undefined" :data-pair="row.cells.length===2 || undefined">
        <div v-if="row.kind==='hero'" class="hud-fps" data-hud-metric="fps" :data-fps-state="fpsValid?'live':held?'held':'unknown'">
          <svg v-if="!singleRow" class="hud-symbol" viewBox="0 0 24 24" aria-hidden="true"><path :d="instrumentPaths.pulse"/></svg>
          <span class="hud-fps-label" v-text="fpsLabel"></span>
          <strong :class="{'hud-fps-placeholder':!fpsValid&&!held}" v-text="fpsValid?readings.fps?.text:held?.fps??'—'"></strong>
        </div>
        <div v-else-if="row.kind==='cores'" class="hud-chart" data-hud-metric="cpuCores">
          <div class="hud-core-bars" :style="{'--hud-core-cols':coreLayout.columns}" role="img"
            :aria-label="coreValues.map((v,i)=>coreLabel(i)+':'+(v===null?copy.unknown:v+'%')).join('，')">
            <div v-for="(usage,i) in coreValues" :key="i" class="hud-core-track hud-core-tile"
              :data-core-index="i" :data-core-state="usage===null?'unknown':'live'">
              <i v-if="usage!==null" :style="{height:percentBar(usage)+'%'}"></i>
            </div>
          </div>
        </div>
        <template v-else>
          <span v-if="row.kind==='head' && (group.key==='cpu'||group.key==='gpu')" class="hud-device">
            <svg class="hud-symbol" viewBox="0 0 24 24" aria-hidden="true"><path :d="instrumentPaths[group.key]"/></svg>
            <span class="hud-device-name" v-text="device(group.key)"></span>
          </span>
          <span v-if="row.kind==='bottom' && acFooter" class="hud-ac">
            <svg class="hud-plug" viewBox="-16 -16 32 32" role="img" :aria-label="copy.plugged"><MonitorBatteryPlug/></svg>
            <span v-if="vertical || (singleRow && skin!=='blue')" v-text="copy.plugged"></span>
          </span>
          <div v-for="item in row.cells" :key="item.id" class="hud-metric"
            :class="['hud-slot-'+item.id,{'hud-meter-only':!item.number,'hud-meter-pair':item.meter && item.number}]"
            :data-hud-metric="item.number?item.id:undefined" :data-percent-alert="percentGraphAlert(item.id)"
            :data-hud-group="item.id==='clock'?'附加':undefined">
            <svg v-if="inlinePlug===item.id" class="hud-plug" viewBox="-16 -16 32 32" role="img" :aria-label="copy.plugged">
              <MonitorBatteryPlug/>
            </svg>
            <svg v-else-if="item.id==='batteryPercent' && item.number" class="hud-cell" viewBox="0 0 25 14" :aria-label="copy.batteryPercent">
              <rect x=".8" y=".8" width="21" height="12.4" rx="2.5" stroke="currentColor" stroke-width="1.6" fill="none"/>
              <rect x="23" y="4.1" width="2" height="5.8" rx="1" fill="currentColor"/>
              <rect v-if="percentValues.batteryPercent!=null" x="3" y="3" :width="16.6*percentValues.batteryPercent/100" height="8" rx="1" fill="currentColor"/>
            </svg>
            <svg v-if="item.id==='clock' || (item.id==='batteryTime' && singleRow && skin==='blue')" class="hud-symbol" viewBox="0 0 24 24" aria-hidden="true">
              <path :d="item.id==='clock'?instrumentPaths.clock:instrumentPaths.time"/>
            </svg>
            <span v-if="showCaption(item.id,row.kind)" class="hud-metric-label" v-text="caption(item.id)"></span>
            <span v-if="item.number" class="hud-number">
              <span class="hud-value-digits" :style="{fontSize:metricScale(item.id)+'em',minWidth:numberSlots(item.id)+'ch'}" v-text="readings[item.id]?.text"></span>
              <small v-if="readings[item.id]?.unit" v-text="readings[item.id]?.unit"></small>
              <span v-if="isHot(item.id)" class="hud-temp-warning" role="img" :aria-label="copy.hot" :title="copy.hot">!</span>
            </span>
            <div v-if="item.meter" class="hud-percent-graph" :class="{'hud-percent-graph--inline':item.number,'hud-percent-graph--battery':item.id==='batteryPercent'}"
              :data-hud-metric="item.meter" :data-percent-alert="percentGraphAlert(item.id)" :data-percent-state="percentValues[item.id]===null?'unknown':'live'">
              <div :class="item.id==='batteryPercent'?'hud-battery-track':'hud-percent-track'" role="meter"
                :aria-label="caption(item.id)" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="percentValues[item.id]??undefined"
                :aria-valuetext="percentValues[item.id]===null?copy.unknown:undefined">
                <i v-if="percentValues[item.id]!=null" :style="{width:percentValues[item.id]+'%'}"></i>
              </div>
            </div>
          </div>
          <div v-if="row.kind==='trend' && graphVisible" class="hud-chart hud-chart--fps" data-hud-metric="frametimeGraph">
            <svg viewBox="0 0 240 40" preserveAspectRatio="none" role="img" :aria-label="copy.frametimeGraph" :data-curve-state="framePaths.length?(held?'held':'live'):'unknown'" overflow="hidden">
              <path v-if="!framePaths.length" d="M0 20H240" stroke="currentColor" opacity=".35" stroke-dasharray="3 5" vector-effect="non-scaling-stroke"/>
              <MonitorWaveScroll :data="renderData" :enabled="!held && !!framePaths.length">
              <polyline v-for="(path,i) in framePaths" :key="i" :points="path" fill="none" stroke="currentColor" stroke-width="1" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
              </MonitorWaveScroll>
            </svg>
          </div>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* Unispace Bold 5.000, Typodermic Fonts, CC0. HUD glyph subset from https://typodermicfonts.com/assets/downloads/cc0-fonts/unispace.zip */
@font-face{font-family:'YMCC Unispace';font-weight:700;font-display:swap;src:url(data:font/woff2;base64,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) format('woff2')}
@font-face{font-family:'YMCC Terminal';font-weight:700;font-display:swap;src:url(data:font/woff;base64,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) format('woff');}
/* The output page allows data: fonts only. Label glyphs subset from the
   product Mincho SC/JP faces, OFL (src/assets/mincho/LICENSE.txt). */
@font-face{font-family:"YMCC HUD Mincho SC";src:url(data:font/woff;base64,d09GRk9UVE8AABHMAA8AAAAAFZAAAgDEAAAAAAAAAAAAAAAAAAAAAAAAAABCQVNFAAAQeAAAAI4AAADeQuNP7kNGRiAAAAR4AAAMAAAADRz7BEmqR1BPUwAAEQgAAAAgAAAAIER2THVHU1VCAAARKAAAAEYAAABI0M7Mwk9TLzIAAAG4AAAAUAAAAGCoc9WBVk9SRwAAEXAAAAAIAAAACANxAABjbWFwAAAEEAAAAFIAAAB0fkzeQmhlYWQAAAFYAAAANgAAADY1IAESaGhlYQAAAZAAAAAgAAAAJAhuAtFobXR4AAAReAAAABYAAAAWBLEA3G1heHAAAAGwAAAABgAAAAYAClAAbmFtZQAAAggAAAIFAAAEemBEgAJwb3N0AAAEZAAAABQAAAAg/7gAMnZoZWEAABGQAAAAIgAAACQF3xIJdm10eAAAEbQAAAAWAAAAFgR5AF4AAQAAAAIAxH7SbZVfDzz1CAMD6AAAAADixyBbAAAAAOdTnBoACv+cA+MDXQAAAAMAAgAAAAAAAHicY2BkYGCp//eIgYH5BQMXAyvzYwZGBlTACABw8gRHAABQAAAKAAB4nGNgZr7L3MLAysDA1MUUwcDA4A2hGeMYjBhNGBiYmDgZEIADie3o4uTPwBDYWsLGXPC/g4GBpZ5RjoGBgREkx8TEdJOBgUGBgQ0A/XoKaniclZNdbtNQEIW/NAWpD3QFPFxVSAWJOmmpQKISUhqoapEmUhx++ugmjmMR/8i+SehGULfAOytgDayBdaAZ31RpX1Bl2T7X98z4zJm5wA4lTRrbO8ANONzgKTcOb7HLL4ebPOO3w9sbnEd85a/Djzc4T7Z+NN45vMtx8w8/MRzR5pA3HCg64hhDhwk5V0QYnjPDYil4S4sWK708wluOx5iclBYveIlhRYJlhmFIREVEyZKICYYzcjIshj4hqf5hn4CcBSVjIvbxuOSCLl0MFyRkjJmRYwjoas6YBXNCylvmJk9YB5wTEbLkms+qoCLRf0vFHm3avOJE+Vb1ZywxHOK5+4SUkG9EypgS8V3VSvRrzTBiRkJ1pyqpZIplpeqEXzPmJFpdpn6IEwsyJqrMqFvCDfDpYRhQKHczc+9OBvH5fl1r7eZByib6tpQkXLHAOn11zlCfe3QIMPgE7GE41bWsRMcXfEacM+ATI113GDKkQ58RPh80dsAQQ5cBfd5rhK+43jvTqetzieEjvnIkd+RmqfZJelCo+kq15/o1IaVQh0W51B8QaYUP99UwdVnXsZXGjEmYKlN6Ka7IDIbErhfCKUnVy3VHRKEwxU1RJ7uWELuxH5Pr2SjJdIJjDNfuNMiM1Jqkc7Wi/3XVu3daK8ba2QJLhafa5nhaY0xLne/9A99xtnEAAAB4nGNgYGBiYGBgZmBgEGFgZmAE0ywMCWBagIGZgSWwNTgxLCOSJToiTj3Nrri9hO3/fwYGbKLratYsXDl7OcOStQvvzzzZ09gDMQ8DAABKWxrZAAB4nGNgZgCD/1sZjCAsVAAALMIB6nicZVZpVFRXtr4F3iH3lCRwKagquVQBIooyC04oKojgQGxBTScooowaKRpKkGiSCiqRFDUXVYCMJVI4YPugAceIAwoqZjBZPlvtpDO0pn1tbPPivnjK0Avs/tV/9tprD9/e+1tnnfWJiEluhEgk4n6/OjFxdWHR1gJVemJYSm52WcV4eI4wRfDTiv0FXiT4uwn+7oJiUm3Ii/LRf5L+oUSCWMETxNiYOFA487owIg72Y/8hnir8rydBi0SUx4lzF796uCRHtSU3NSe3SF2orkhUFVeUFOYXqJXRkVFzwqIjo2crJwqU0wvU6uL5ERHl5eXh2eOR8K2qHREzZinLC9UFyrW5pbklZbk5ymRVkVqZlr0jVxmSrtpZsjU3JFz5ylEWliqzleqS7JzcHdkl25WqvH8jFxYp1QW5ynVFhercHGW6OludW6rMLsqJUJUoVeqC3BLlVtXOInVJYW5p+DgJylcsKNMTJ1j4b15i/js0lwgQiWgxJ/OfOiNqzsKlKavT39q4paBI/Z5mv9ZoO9jSfuRE71mb0aZXICfEOBH9UXWVxh+Njf2/hkAzeb0CjRHvaQjkhAQnolsMdVaTBY2NvdAQaIzYqyHQLL5Wh+gGu9GGaKfBjKj6cZeyqEhEWVUkoie8BpvRhsaIoIk25YRFEzZAQ6A2c834mCkaAmn9P6ARPVHthNecyNubQIvHt9D6f0gjJ/g5EQTjYIhA1MRIInQwrDe6OK5jASwpfzMvLzffy51wIwiCEIkIlmDdCBHhTvSLPN22uSdOmk7GUhxtYUxKj1GxE8Kiea8fIBiSE3gcCqGwBUK8A7m/CbGjjyXJn6w4kOaP4ykcOUS+vOSgh691NSmgmjbsJ7lnMH/4z3/tAfdTqX+Kb1wKkvAnoMNf/mLrNfUbzjDwrqufen9/ZUUeDrYu5L/4sOM9h9qx07LN9A4DCQfbL/5dLpwM4bHvM+mKpST3N5xF6c/qPtVdPKSvtekaGO7vLvIlLRFiIZnW4EX52A/7YnfGQ1g6jYeoWF4kBEGY94AQNPpY4gpwoeWsq+UwNTRy2KYQJPTPGd8sPrYV+PQH4HQtz2eG6Q5DrVVfx8BvAeyp2BGtPGE6iYsgAc6vYfEbEBXDeuxyQobzS9tfFvEQ5/QCDjj8GnBfgw/2AJ+L4INZ8LkDMoxA5v2gwNvNyv1WAGbBJumnuZed3+Q4KJtdp7Mr3t+2q7C0kME3wnnootISwpdgv3SjRnrScsJ6vJbBA3PZkzT3W8GDNQ6q7/pha40Cyuawy6ki2y/9dwYGrshARPWuPr/hq+y9ldIlgayLbKIvXem0KTq/X5nIwh763B7DreZPO5tlNTYcZ8Jc+7wLMvh+Ecv9Zo2hLtpbv1U2MSaDXq+X237c4KB7b7WZahSQsZpNULL4dhPd0KAzNCga1Q079CrrfssBSzWDF1L1jbbG2kZHdb3ZUIennJI2merMBjksS2KXBbH4l6bxlQcud9gUQiUekeCMGMig8S0fnEFzL63zIIMSqoR+CY6Lgjgaf+eD48Yb5kAc5bES/DU24ajTS3gMgVzxaPPoAwle3ki+NDjpS1cP1SqEELp3XXdqUxr4xf0EZvxgiIE9YSzj8v1QgjMPl+INqbh+EQ6WWfYPX7n81dl7soPYrX1217I3sfucUEwnWjVSkJ/7+bOv7zPcSez1DCLzobS1X9s2hSvWXzt86YKdsdGbF2i3TcHpWNF2P1hxH1APKNphWrvBajDb8esgkiYtIUOp9sG2wabLHTUWs66Owcvw/0kcPa1/au5lAFF7sLgY01kBOZffvf2HHxmPMAiD9bHs2NgPGmIOH8zP571gCwRBPoR4f8ZljQ6OOiQLgkn8R+pgV/1x+7E0FqcNadJ3p5WtkuEDK9h1eOYcHInFmLRWSoePXew+28u4Ejvom+f7GmoUQh7dbLCYDNb1LdLTV09ePzrMCB/G8+tOR36mlVe7wiWJkWT+HYqLaNXXmnUHc/XSax03uno7g8cfNCtdvDSZhTPU7jx1ljp/tlnKfYOZhSxOpjRVVe+rsYdlLj/4Udvu5rKmnaZtho0MxNY7LjyWw2rIm8frFVzW273zhrRyDyhtgiFnl/OU8x9d26J5r2u/1j+PeBjxvBncj4N3LUgxAeJ2kHo7+ryJFK6kG+aDUiJsp7mn3Z0vMxqo7pNxPPTQ9v3GjwwfMKb3dDvy5M+sdf335PAsgXXtaKYvXuq0K4TXYHkqzRX34eDOajxixHNxC2Zk1t2w/vSPt/ufyobW3kw4kQyKFTfBgn/t63igf2qEyQynPrOSxUNtdP/NQ+YaBTxKYYufw6YlbPYTqsNoqa2px/F1UtxZRXO7SrDsAqmhg+7+fi1ZCQlUu8FiGf9rKqJxVD2JCypprqQbu58mXXcb6dN97TYF97QbJv9TIpBdGAJ5j21OgT+2865qFgu+Ti+YD4HYE6RWCPwcAk0Q7N044O1Qco0DL5JhWIKX3yjHou3YU7VIZt9358rtbwZ/SmW5poGXd3sklVV9SSdn6mNk4IndwQvq8V1wY7jmVnjnjsQhoDyauz+Ap9tJ1+JkgacdepNVV4eX1EtdSfhEJP/CN55ffzrmc6184VRyLsUdHxBk9EGd2WgwMwaKO9F65vYhS40CroSyWJjOcs0Drq2tNNfcenX4aL1CQPCtBPu6EPjSuGsSeAgIe9AeoHRei+Gn80BvP/b4u9k/xZibLlcchMAFLESCFygg9AT4ebct5jozfxkNleytcm7qWGl8UwZkBLwBO3DvOYZzxAtf4ZWSffuuZd6L706Rgeyts6DFvxqYl9MwKfkOy2xGq01XL3v07fDN7v4DVil+PQt7btmwhxE8hUrJ/iqSa888pGrK/GSjucpcZT7AuGaE8+CiyjZnrcqvYCqrdn+slXOWzHN40jL2+fG3316btbFM9sH+0o+18ovY26gzGQxG2dPOH47ccOh31ez6pILhHPeBmAYBkIe7hvZWSe07bX+wFDF4M/W8H9jPbg7UVltrTPqKfGnt3sGWL45fOy5zfFxvNtlw7HfSiqxdGytyGO5QJva7+0FZeXGpSoZl1EDL4JHujuYDNrPBGnReKqz5HYszKM4Rf+O4CQi8uZrhLmUKy1yPJItmknjNtWksXtkgDXH5R/KCD37/MHXllsOigE2CeCq/rn/2Da3cY40TUgL4Pzs/j2T3O73AA5QweTYfxIPiOgSMQKD34+IFPIeLayFQch1Hz2Y5Tw0EPnz89eD5cR59C0jYR3PPisGNstWQOLGVvnr1WL2i9TqOwTlLWZyCz4Tzo5Ez2U2n53+hlScFkYmQsorN7lt8QytPnUVuhJiRrEPU+VtHa2sUgnQei7kn0pXLSGyi8LQr5FqakxBzb6eERbE/YUNIOP8Qd1IcLn5Hs7WytIoRbguBEpy0CpJo2OwzgpNSKRwAmyWrIOk6BQE4SQJJIziJ5sjFrjAIl+Bqevv/bDqllWctIUFDexBuIhHLCUrxtMN+iPQSAsTTjvghhRfWa/3IZC3Vw/agnnticc898eQaseeLh5L/ZJws+CBni1j85Gjrq9we7yMcETMufGhiMsERMiKAmE7MIqKJuUQCkUqkEenEBiKLyCO2EyqinNhD7COqCSPRQjiJPxJ9xDniMjFEfEncI34gHhE/E8+JMREtmizyFk0RTRXNEsWI5ouWiFJFa0SbRO+KdlJY/imJoni94i1EYfkFElHY91MS0a0Ge63Jgtp0tXqLFVFvsuiRdM2K8fTMQRLhwgmJOJXFvk+kq5aRKIzXjUtQDycK5esR3WqcUJrUIYPJqkNOCHcicgY7jlo3jhrB1jHIbrDZDXUy5FTN4Cd0JqxFdJPBbjGa8WvfS3+XRqImeuCy065AdMsrvOtaeUo4iZwqWOCFBrXy5bEkwm/HsRMHZPYsjGcR3aC3m0wmBpkx+710bRqJqLXsK/hMNC4p4vh/T1nMIrPebDRZZIjElyNe7SC4o3AWvx7CIpnjkzqL0c5MiGEoo5DNojeYFAg2Ro3fGs3iN0JYxBy2Wm0GBWrXm2p19gkaMk/Nu6WVJ4a8onV9X+x1rXxRGInqlfym3oT5LPoX+IGu6nicpY8rDgIxAAWntAEEAkEICoFYQXqGKoJCIrBlf2126SbNCrgA4QhIjsSNljTBIXnJmDGThwCmOAoUk93+cETnt9hi6lg2GGdDjXY2eHRjg0W3tg8YxqSNUKzZkPH8GolixpwFd8TwQsgTYnigWKJ8Xp19XvW+KLvYXcJfxe1PcYVIyDfpleD6ARY5KEQAAAABAAAACgAcAB4AAURGTFQACAAEAAAAAP//AAAAAAAAeJxjYGRgYOBicGFwY2B3cfMJYdBJrizKYTBLL0rNZjDLSMxLB5OZDGbZiXmJDGY5iSV5DGYMLAwMDAz//4NICAAALAoPJAAAAAEAAANwAAAD6ABkAFkAGAAbAA4AIQA8ACoAFgAKAAB4nGNgFGBg/PKPh4GB+QWDCIMI8xUGBgZGBmTACABpoQP9AAAD6AAAABkAGQAnABYAFAAbABkAFAAkAAA=) format("woff");font-weight:100 900;font-display:swap;unicode-range:U+5185,U+5361,U+5668,U+5904,U+5B58,U+5E27,U+663E,U+7387,U+7406}
@font-face{font-family:"YMCC HUD Mincho JP";src:url(data:font/woff;base64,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) format("woff");font-weight:100 900;font-display:swap;unicode-range:U+4E2D,U+4E3B,U+50CF,U+51E6,U+592E,U+61B6,U+63CF,U+7406,U+753B,U+79D2,U+88DC,U+8A18,U+9593}
/* Original seven-segment numerals only. Inline the 1 KiB WOFF so the
   instrument readouts require no system font, file lookup or network request. */
@font-face {
  font-family:"YMCC Seven";
  src:url("data:font/woff;base64,d09GRgABAAAAAAQMAAoAAAAAB6gAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAABPUy8yAAABZAAAADgAAABgSERHEWNtYXAAAAG0AAAALgAAADQADACMZ2x5ZgAAAfwAAAFbAAAEZtRmRsNoZWFkAAAA9AAAADYAAAA2IK4++GhoZWEAAAEsAAAAIAAAACQFcAGpaG10eAAAAZwAAAAYAAAAGAKPAh1sb2NhAAAB5AAAABgAAAAYBUcGQG1heHAAAAFMAAAAGAAAACAAEwAsbmFtZQAAA1gAAACoAAABMjIQcNlwb3N0AAAEAAAAAAwAAAAgAAMAAAABAAAAAQAAq/X8618PPPUAAwPoAAAAAN/WfYAAAAAA39Z9gAAh/+QByQM0AAAAAwACAAAAAAAAeJxjYGRgYG75P4eBgfEVgyKDIuNJBkYGVMAIAGviBB14nGNgZGBg4GbQYmBnAAEmMIkEAAZFAEB4nGNgZnzFOIGBlYGFgTBgRObY29vbMzAwGDBYMrf8n8PAwNzCkAKTY+piNmFgYFBgYAAADq0G3wHqAAAAIQFvACEANgAhACEAIQA2ACEAIXicHcdBDcAwDAQwtwmEASiEfccfQRHdpLwsY6PwKGtsB63nX4I3yZ37AVHLBpUAAAAAAAAAQwBdAJcA0wEBATsBfQGiAe8CM3icjVPNSsNAEJ7pGiNKA6HUUMGti0jw1hBNPBVy6a2HhiI+gjfPvoXgW/gSevCSQ9/Bg/e+gN2WTPOza5Y0l2UyhPn+ZuAYxPYXM3YHFpyBCx5cwjXAIBaeLdD272PPpRfzhs9ib2j7Lr0Rx2Q8lRt8HCXzfn+ejOQHsulYfvJh2WHnnCdyzWerhbO5charGZfrhHNMqdX7oRb08AUczNgpsQANNytn4bc6BiwDc403Um0TVyr/MZavIWIYyu0y/0oL6ipj+RYEkxMq/YRzAAuiLphF3YaJS82wBqr8qs0COAKh+JPjwoB0eYR3o/gl8rmiQinN6/3RvIcgmDxrNrb56CsYJk2pjtVU5Fegup7WrVNR1fT2Ko3YWoL4Xm1ejV+neFHoZhCRpyUHw843N9ywzwC2Uc1ttyvy6J8ut1SK7XZTueh2n/e8xIGMi719OhR1QcgY+A7Kqf2DAHicbcs9CoNAEIbh198QE4SApArEOqAo5AbbpLFRECwtFhFEYUXPkBPkvEHZoEWmGB6++QY488FgGQNv3cuYHPC0LXwu2vau43Diru3i8cDCsI8YBDy1TXxe2hY3Sm1713G4orRdAt5VJkRYyFn2uWymrlZbEKZxUko1tsPK5RCtByoyBIKQAsmMpCdH0jDRUaP+NkJSYhJKJIqRlmGX/j6i7eML0k4ma3icY2BmwAsAAH0ABA==") format("woff");
  font-style:normal;
  font-weight:400;
  font-display:swap;
  unicode-range:U+0030-0039;
}

/* Shared geometry is content-sized: a disabled sensor costs no space. */
.ymcc-hud {
  --ink:#f1f7ff; --low:#afc8de; --line:#90c2ef3b; --hot:#6fc5ff; --track:#8cbfe332; --teal:#71ebcf;
  --num:var(--ink); --accent-meter:var(--hot); --hud-accent:var(--hot);
  --back:linear-gradient(150deg,#162b43,#0c1929 54%,#09131e); --edge:#75bdf883; --footer:#26415ca6;
  --outer:calc(9px + var(--hud-gap) * .5); --space:calc(4px + var(--hud-gap) * .6);
  --small:calc(12px * var(--hud-text-scale)); --normal:calc(14px * var(--hud-text-scale));
  --reading:calc(17px * var(--hud-text-scale)); --hero:29px; --meter:var(--accent-meter);
  position:relative;display:flex;width:max-content;align-items:center;isolation:isolate;contain:layout paint;
  box-sizing:border-box;overflow:hidden;color:var(--ink);line-height:1.15;white-space:nowrap;font-weight:600;
  font-variant-numeric:tabular-nums;pointer-events:none;user-select:none;text-align:left;letter-spacing:normal;
  border-radius:calc(var(--hud-radius) * 1.3);text-rendering:geometricPrecision;
}
.ymcc-hud * {box-sizing:border-box;}
.skin-red {
  --ink:#fff3e3; --low:#ffaf81; --line:#c03526; --hot:#ff6c32; --track:#532020; --teal:#62f9b1;
  --accent-meter:var(--teal); --num:#fff13e; --edge:#ff453c; --footer:#50161aa6;
  --back:linear-gradient(150deg,#2e0909,#160608 44%,#0f0606);
}
.skin-gold {
  --ink:#f7f8ef; --low:#c0cdd4; --line:#4e5e66; --hot:#ffe739; --track:#405057; --teal:#65ebf4;
  --accent-meter:var(--teal); --edge:var(--hot); --footer:#28373da6;
  --back:linear-gradient(150deg,#20292d,#101519 60%,#0e1318);
}
.hud-plate,.hud-image-underlay {position:absolute;inset:0;pointer-events:none;border-radius:inherit;}
.hud-plate {background:var(--back);opacity:var(--hud-opacity);box-shadow:inset 0 0 0 1px var(--edge);z-index:-2;}
.hud-image-underlay {width:100%;height:100%;object-fit:contain;object-position:right bottom;opacity:var(--hud-image-opacity);z-index:-1;}
:is(.skin-red,.skin-gold) {
  --cut:calc(5px + var(--hud-radius) * .55);border-radius:0;
  clip-path:polygon(var(--cut) 0,calc(100% - var(--cut)) 0,100% var(--cut),100% calc(100% - var(--cut)),calc(100% - var(--cut)) 100%,var(--cut) 100%,0 calc(100% - var(--cut)),0 var(--cut));
}
.skin-red .hud-plate {
  --tape:repeating-linear-gradient(120deg,#ff453c 0 5px,transparent 5px 10px);
  --corner:var(--edge) var(--cut),transparent calc(var(--cut) + 1px);
  background:var(--tape) 16% top / 74px 4px no-repeat,var(--tape) 84% bottom / 74px 4px no-repeat,
    linear-gradient(135deg,var(--corner)),linear-gradient(-45deg,var(--corner)),
    linear-gradient(45deg,var(--corner)),linear-gradient(-135deg,var(--corner)),var(--back);
  box-shadow:inset 0 0 0 1.5px var(--edge);
}
.skin-red .hud-plate::before,.skin-red .hud-plate::after {
  content:"";position:absolute;left:1px;top:10px;width:5px;height:min(42px,52%);background:var(--edge);transform:skewY(-45deg);
}
.skin-red .hud-plate::after {left:auto;top:auto;bottom:10px;right:1px;}
.skin-gold {
  clip-path:polygon(var(--cut) 0,36% 0,calc(36% + 6px) 4px,76% 4px,calc(76% + 6px) 0,calc(100% - var(--cut)) 0,100% var(--cut),100% calc(100% - var(--cut)),calc(100% - var(--cut)) 100%,0 100%,0 var(--cut));
}
.skin-gold .hud-plate {
  background:linear-gradient(var(--teal),var(--teal)) 63% 4px/18% 2px no-repeat,
    linear-gradient(var(--hot),var(--hot)) 80% bottom/17% 4px no-repeat,
    linear-gradient(-135deg,var(--hot) var(--cut),transparent calc(var(--cut) + 1px)),
    linear-gradient(-45deg,var(--hot) var(--cut),transparent calc(var(--cut) + 1px)),var(--back);
}
.skin-gold .hud-frame {background:radial-gradient(#b5eaff33 .7px,transparent 1px) 0 0/5px 5px;}
.hud-empty {padding:12px 16px;color:var(--low);font-size:var(--normal);}
.hud-group,.hud-row,.hud-device,.hud-metric,.hud-fps,.hud-ac {display:flex;align-items:center;}
.hud-group {position:relative;column-gap:var(--space);row-gap:4px;}
.hud-row {gap:var(--space);}
.hud-device,.hud-fps-label {color:var(--hot);font:800 var(--normal)/1.12 var(--hud-labels);}
.hud-device {gap:6px;flex:none;}
.hud-device-name {max-width:18em;overflow:hidden;text-overflow:ellipsis;}
.hud-symbol {width:19px;height:19px;flex:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round;fill:none;}
.hud-metric,.hud-ac {gap:4px;color:var(--low);font-size:var(--small);}
.hud-metric-label {font-size:var(--small);color:var(--low);}
.hud-number {display:inline-flex;align-items:baseline;gap:2px;color:var(--num);font:600 var(--reading)/1.1 var(--hud-digits);font-variant-numeric:tabular-nums;}
.hud-value-digits {text-align:right;}
.hud-number small {font-size:var(--small);font-weight:600;color:var(--low);}
.hud-temp-warning {font:bold .88em/1 "Segoe UI",sans-serif;color:#ff5843;}
.hud-fps {color:var(--hot);gap:6px;align-self:stretch;justify-content:center;}
.hud-fps strong {
  min-width:3ch;text-align:right;color:var(--num);font-family:var(--hud-fps-font);font-synthesis:none;
  font-size:calc(var(--hero) * var(--hud-text-scale) * var(--hud-fps-factor));line-height:1.05;font-weight:var(--hud-fps-weight);
}
.skin-red .hud-fps strong {letter-spacing:.015em;}
.skin-gold .hud-fps strong {letter-spacing:-.04em;}
.hud-fps strong.hud-fps-placeholder {text-align:center;}
.hud-chart--fps {position:relative;overflow:hidden;color:#f1f6fb;width:68px;height:25px;}
.hud-chart--fps svg {position:absolute;inset:0;display:block;width:100%;height:100%;overflow:hidden;}
:is(.hud-tall,.skin-red) .hud-chart--fps {
  background:linear-gradient(90deg,color-mix(in srgb,var(--line) 50%,transparent) 1px,transparent 1px) 0 0/11.11% 100%,
             linear-gradient(color-mix(in srgb,var(--line) 50%,transparent) 1px,transparent 1px) 0 0/100% 33.33%;
}
.hud-core-bars {display:grid;grid-template-columns:repeat(var(--hud-core-cols),minmax(4px,1fr));gap:2px;height:18px;}
.hud-core-track {display:flex;align-items:flex-end;background:var(--track);border-radius:1px;overflow:hidden;}
.hud-core-track i {width:100%;background:var(--meter);}
.hud-percent-graph {min-width:36px;flex:auto;color:var(--meter);}
.hud-percent-track,.hud-battery-track {height:5px;overflow:hidden;border-radius:4px;background:var(--track);}
.hud-percent-graph i {display:block;height:100%;background:currentColor;border-radius:inherit;}
:is(.skin-red,.skin-gold) .hud-percent-graph {mask-image:repeating-linear-gradient(90deg,black 0 8px,transparent 8px 10px);}
.skin-red .hud-percent-graph {transform:skewX(-14deg);mask-image:repeating-linear-gradient(90deg,black 0 5px,transparent 5px 7px);}
:is(.skin-red,.skin-gold) :is(.hud-percent-track,.hud-battery-track) {border-radius:0;height:7px;}
.hud-meter-pair {position:relative;}
.hud-row-memory .hud-metric-label {color:var(--hot);font:700 calc(13px * var(--hud-text-scale))/1.1 var(--hud-labels);}
.skin-blue .hud-memory {--meter:#80b6ea;}
.skin-red .hud-memory {--meter:#ff794b;}
.hud-battery {--meter:var(--teal);}
.hud-cell {color:var(--meter);width:25px;height:14px;overflow:visible;flex:none;}
.hud-ac {color:var(--teal);}
.hud-plug {display:block;width:22px;height:22px;flex:none;}
.hud-metric .hud-plug {width:25px;}
.hud-row-bottom .hud-symbol {width:16px;height:16px;}
.hud-slot-clock .hud-number,.hud-slot-batteryTime .hud-number {color:var(--ink);}
[data-percent-alert="warning"] {--meter:#ff5645;--num:#ff7868;}
[data-percent-alert="caution"] {--meter:#ffb044;--num:#ffbf53;}

/* Wide plates. Whole groups can wrap at the carrier's minimum legible scale. */
.hud-wide {min-height:46px;align-items:stretch;}
:is(.hud-wide,.hud-pill) .hud-group {padding:6px var(--outer);}
:is(.hud-wide,.hud-pill) .hud-group + .hud-group::before {
  content:"";position:absolute;left:0;top:22%;width:1px;height:56%;background:var(--line);
}
.hud-wide .hud-group:first-of-type.hud-frame:has(.hud-fps) {padding-left:0;}
.hud-wide .hud-row-hero {align-self:stretch;}
.hud-wide .hud-fps {min-width:128px;padding:2px var(--outer);}
.hud-wide .hud-fps-label {font-size:calc(16px * var(--hud-text-scale));}
.hud-wide:lang(ja) .hud-fps-label {font-size:calc(13px * var(--hud-text-scale));}
.hud-wide.skin-blue .hud-fps {margin:-5px 0;background:rgb(33 131 200 / calc(.2 * var(--hud-opacity)));border-radius:calc(var(--hud-radius) * 1.2);}
.hud-wide.skin-blue .hud-slot-batteryPower .hud-number {font-size:calc(16px * var(--hud-text-scale));}
:is(.hud-wide.skin-blue,.hud-pill) .hud-meter-pair .hud-percent-graph {
  position:absolute;right:0;bottom:-4px;width:38px;
}
:is(.hud-wide.skin-blue,.hud-pill) .hud-meter-pair :is(.hud-battery-track,.hud-percent-track) {height:3px;}
.hud-stacked {--hero:38px;min-height:62px;}
.hud-stacked .hud-group {display:grid;grid-auto-flow:column;grid-template-rows:auto auto;align-content:center;row-gap:5px;padding-block:9px;}
.hud-stacked .hud-group + .hud-group::after {content:"";position:absolute;width:4px;height:4px;left:-1px;top:10px;background:var(--hot);}
.hud-stacked .hud-row-hero,.hud-stacked .hud-row:only-child {grid-row:span 2;}
.hud-stacked .hud-fps {min-width:148px;margin-block:-8px;padding-inline:18px;}
.skin-red.hud-stacked .hud-fps {border-right:1px solid var(--line);}
.skin-gold .hud-fps {color:#10171c;background:var(--hot);clip-path:polygon(0 0,100% 0,100% calc(100% - 16px),calc(100% - 16px) 100%,0 100%);}
.skin-gold .hud-fps :is(strong,.hud-fps-label) {color:inherit;}
.skin-gold.hud-stacked .hud-row-hero::after {
  content:"";align-self:end;width:14px;height:14px;transform:skew(-40deg);margin-left:-14px;
  background:repeating-linear-gradient(90deg,var(--hot) 0 4px,transparent 4px 7px);
}
.hud-stacked .hud-chart--fps {width:126px;height:21px;flex:auto;}
.hud-stacked .hud-row-trend {flex-direction:row-reverse;}
.hud-stacked .hud-row-trend .hud-number {color:var(--teal);font-size:calc(14px * var(--hud-text-scale));}
.hud-stacked .hud-row-stats {justify-content:space-between;--reading:calc(15px * var(--hud-text-scale));}
.hud-stacked :is(.hud-row-head,.hud-row-gauge,.hud-row-charge,.hud-row-bottom) {justify-content:space-between;}
.hud-stacked .hud-row-head {min-width:148px;}
.hud-stacked .hud-row-head .hud-number,.hud-tall .hud-row-head .hud-number {font-size:calc(22px * var(--hud-text-scale));}
.hud-stacked .hud-row-head :is(.hud-slot-cpuTemp,.hud-slot-gpuTemp) .hud-number {font-size:calc(19px * var(--hud-text-scale));}
.hud-stacked .hud-row-gauge .hud-number {color:var(--ink);font-size:calc(16px * var(--hud-text-scale));}
.hud-row-gauge .hud-meter-only {flex:1;min-width:86px;}
.skin-red .hud-device {
  color:var(--ink);background:#ad271c;min-width:96px;justify-content:center;padding:2px 15px 2px 5px;
  clip-path:polygon(0 0,100% 0,calc(100% - 9px) 100%,0 100%);
}
.hud-stacked .hud-row-memory {grid-row:span 2;display:grid;grid-template-columns:auto auto auto;gap:7px var(--space);}
.hud-stacked .hud-row-memory .hud-metric {display:contents;}
.hud-stacked .hud-row-memory .hud-percent-graph {grid-column:2;min-width:65px;}
.hud-stacked .hud-row-memory .hud-number {grid-column:3;}
.hud-stacked .hud-row-memory .hud-metric:first-child > * {grid-row:1;}
.hud-stacked .hud-row-memory .hud-metric:nth-child(2) > * {grid-row:2;}
.hud-stacked .hud-slot-batteryPercent {flex:1;gap:8px;}
.hud-stacked .hud-slot-batteryPercent .hud-number {font-size:calc(20px * var(--hud-text-scale));}
.hud-stacked .hud-row-bottom {--reading:calc(15px * var(--hud-text-scale));}
.hud-stacked .hud-row-extra .hud-metric {gap:2px;}

/* Vertical ledger: the frame summary sits above two independent device rails. */
.hud-tall {
  --hero:42px;--outer:calc(12px + var(--hud-gap) * .5);
  flex-direction:column;min-width:282px;align-items:stretch;padding:6px var(--outer);
  border-radius:calc(var(--hud-radius) * 1.9);
}
.hud-tall:not(.skin-blue) {border-radius:0;}
.hud-tall .hud-group {flex-direction:column;align-items:stretch;gap:6px;padding:calc(4px + var(--hud-gap) * .4) 1px;}
.hud-tall .hud-group + .hud-group {border-top:1px solid var(--line);}
.hud-tall .hud-cpu + .hud-gpu {border:0;}
.hud-tall .hud-row,.hud-tall .hud-metric {justify-content:space-between;}
.hud-tall .hud-row .hud-metric {flex:auto;}
.hud-tall .hud-frame {display:grid;grid-template-columns:auto;gap:8px 14px;}
.hud-tall.hud-has-fps .hud-frame:has(.hud-row-trend) {grid-template-columns:max-content auto;}
.hud-tall .hud-row-stats {grid-column:1/-1;}
.hud-tall .hud-row-trend {flex-direction:column;align-items:stretch;gap:5px;justify-content:center;}
.hud-tall .hud-chart--fps {height:33px;width:100%;min-width:118px;}
.hud-tall .hud-fps {
  display:grid;grid-template-columns:max-content max-content;gap:0 5px;
  min-width:90px;justify-content:start;
}
.hud-tall .hud-fps strong {grid-column:1/-1;min-width:3ch;text-align:left;}
.skin-red.hud-tall .hud-row-hero {padding-right:6px;border-right:3px solid #932315;}
.skin-gold.hud-tall .hud-fps {margin:-15px 0 -5px -17px;padding:15px 14px 5px 17px;}
.hud-tall .hud-device-name {max-width:12em;}
.skin-gold.hud-tall .hud-device .hud-symbol {
  width:27px;height:24px;padding:2px 4px;color:#0c1214;background:var(--hot);clip-path:polygon(0 0,100% 0,100% 62%,77% 100%,0 100%);
}
.hud-tall.skin-blue .hud-gpu {--hot:var(--teal);--meter:var(--teal);}
.hud-tall .hud-row-head .hud-metric {justify-content:flex-end;gap:5px;}
.hud-tall .hud-row-gauge .hud-percent-graph {width:100%;}
.hud-tall .hud-core-bars {height:20px;}
.hud-tall :is(.hud-row-stats,.hud-row-memory,.hud-row-details,.hud-row-extra,.hud-row-charge,.hud-row-bottom) {
  display:grid;grid-template-columns:auto;gap:calc(6px + var(--hud-gap));justify-content:stretch;
}
.hud-tall .hud-row[data-pair] {grid-template-columns:repeat(2,minmax(max-content,1fr));}
.hud-tall .hud-row-details .hud-metric + .hud-metric {position:relative;}
.hud-tall .hud-row-details .hud-metric + .hud-metric::before {
  content:"";position:absolute;left:calc(-4px - var(--hud-gap) * .5);width:1px;height:14px;background:var(--line);
}
.hud-tall .hud-row-memory .hud-metric {display:grid;grid-template-columns:auto auto;gap:5px;align-items:baseline;}
.hud-tall .hud-row-memory .hud-percent-graph {grid-column:1/-1;}
.hud-tall .hud-memory {padding-block:10px;}
.hud-tall.skin-blue .hud-row-memory .hud-metric-label {color:var(--ink);}
.hud-tall .hud-battery {gap:9px;}
.hud-tall .hud-row-cores .hud-chart {width:100%;}
.hud-tall .hud-slot-batteryPercent.hud-meter-pair {position:relative;}
.hud-tall .hud-slot-batteryPercent.hud-meter-pair .hud-percent-graph {position:absolute;bottom:-5px;left:0;right:0;}
.hud-tall .hud-slot-batteryPercent.hud-meter-pair .hud-battery-track {height:3px;}
.hud-tall .hud-row-bottom {
  display:flex;justify-content:space-between;min-height:27px;color:var(--ink);padding:4px 8px;margin-inline:-4px;
  background:var(--footer);--reading:calc(16px * var(--hud-text-scale));
}
.hud-tall.skin-blue .hud-row-bottom {border-radius:calc(var(--hud-radius) * .8);}
.hud-tall .hud-row-bottom .hud-metric {flex:none;gap:7px;}
.hud-tall .hud-row-bottom .hud-slot-clock {margin-left:auto;}
.hud-tall:not(.skin-blue) :is(.hud-frame + .hud-group,.hud-battery)::before {
  position:absolute;content:"";inset:-2px 0 auto;height:3px;
  background:linear-gradient(90deg,var(--hot) 0 16%,transparent 16% 90%,var(--teal) 90%);
}

/* The light capsule expands into a wrapped instrument strip for custom banks. */
.hud-pill {--hero:25px;min-height:56px;flex-wrap:wrap;padding:5px;border-radius:calc(var(--hud-radius) * 1.8);}
.hud-pill .hud-group {flex-wrap:wrap;padding-block:4px;row-gap:9px;}
.hud-pill.hud-compact {border-radius:calc(var(--hud-radius) * 2.8);max-width:none;}
.hud-pill .hud-frame:has(.hud-fps) {padding-left:0;}
.hud-pill .hud-fps {
  display:grid;grid-template-columns:auto auto;gap:0 6px;min-height:46px;
  min-width:101px;padding:3px 10px;border-radius:99px;background:rgb(24 77 123 / calc(.75 * var(--hud-opacity)));
}
.hud-pill .hud-row-hero {margin-block:-4px;}
.hud-pill .hud-fps .hud-symbol {grid-row:1/3;width:21px;height:21px;}
.hud-pill .hud-fps strong {grid-row:1;grid-column:2;text-align:center;}
.hud-pill .hud-fps-label {grid-row:2;grid-column:2;text-align:center;font-size:calc(11px * var(--hud-text-scale));}
.hud-pill .hud-row-head {display:grid;grid-template-columns:repeat(var(--hud-head-count,1),auto);grid-auto-flow:column;justify-items:center;row-gap:3px;min-width:52px;}
.hud-pill .hud-device {grid-row:1;grid-column:1/-1;justify-content:center;font-size:calc(13px * var(--hud-text-scale));color:var(--low);}
.hud-pill .hud-device .hud-symbol {display:none;}
.hud-pill .hud-row-head .hud-metric {grid-row:2;}
.hud-pill .hud-row-head .hud-number {font-size:calc(19px * var(--hud-text-scale));}
.hud-pill:not(.hud-compact) {max-width:730px;min-width:min-content;}
.hud-pill:not(.hud-compact) .hud-group {max-width:100%;}
.hud-pill:not(.hud-compact) .hud-device-name {max-width:12em;}
.hud-pill .hud-slot-batteryPercent {gap:6px;}

</style>
