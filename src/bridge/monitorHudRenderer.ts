// Shared production Vue renderer: content-sized panel, optional full-viewport crosshair.
// Both output carriers consume the same already-admitted YMCC values.
import type { HudDragPlacement } from './monitorHudDrag';
import { createApp, h, nextTick, shallowRef } from 'vue';
import { ageHudData, createHudAgeLease } from './monitorHudFreshness';
import MonitorHudTemplate from '../components/MonitorHudTemplate.vue';
import MonitorCrosshair from '../components/MonitorCrosshair.vue';
import { hudPlacement } from './monitorHudProtocol';
import { validHudViewport, type HudViewport } from './monitorHudViewport';
import { boundedHudData, hudFromUniformSnapshot, normalizeHudDisplayPreferences, sameHudAppearance, sameHudLayoutAppearance, sameHudDisplayInput, sameHudData, type HudData, type HudDisplayPreferences } from './monitorHudModel';
export type HudUpdateOutcome='reused'|'updated'|'measuring';
export function mountMonitorHud(container:HTMLElement, options:{preferences:HudDisplayPreferences;data?:HudData;viewport?:HudViewport;onSize?:(width:number,height:number,fitScale:number)=>void;onError?:(error:unknown)=>void}) {
  const initialPreferences=normalizeHudDisplayPreferences(options.preferences);
  const initialData=boundedHudData(options.data??hudFromUniformSnapshot(null,Date.now(),null,initialPreferences.ymcc.fields.clock === true));
  const preferences=shallowRef(initialPreferences),data=shallowRef(ageHudData(initialData,Date.now()));
  const viewport=shallowRef<HudViewport|null>(validHudViewport(options.viewport)?options.viewport:null),boardSize=shallowRef({width:1,height:1});
  const win=container.ownerDocument.defaultView;
  const ageLease=createHudAgeLease({now:()=>Date.now(),emit:sample=>{if(!sameHudData(data.value,sample,preferences.value.ymcc.fields))data.value=sample;},
    setTimer:(fn,ms)=>win?win.setTimeout(fn,ms):setTimeout(fn,ms),clearTimer:id=>win?win.clearTimeout(id as number):clearTimeout(id as ReturnType<typeof setTimeout>)});
  let disposed=false,observer:ResizeObserver|null=null,observed:Element|null=null;
  container.style.setProperty('pointer-events','none');
  container.style.setProperty('font-family',"'Segoe UI','Microsoft YaHei UI',sans-serif");
  const measure=()=>{
    const el=container.querySelector<HTMLElement>('[data-monitor-hud]');if(!el||disposed)return;
    // A zoomed element can report pre-zoom coordinates on older WebViews.
    // Its unzoomed shrink-wrap parent occupies the actual painted footprint.
    const box=el.parentElement!;
    if(observer&&observed!==box){if(observed)observer.unobserve(observed);observed=box;observer.observe(box);}
    if(preferences.value.ymcc.layout==='cinema'&&!el.style.width)return;
    // Never publish an oversized intermediate layout while the template packs.
    // Transform only the panel. The crosshair and saved zoom remain unchanged.
    const area=viewport.value?.workArea??viewport.value;
    const single=preferences.value.ymcc.layout==='singleRow';
    // Let complete groups flow to the next line only when a single row
    // would require a tiny text scale. Min-content protects the widest group.
    const wrap=area&&single?Math.floor(area.width*7/8/0.5)+'px':'';
    if(el.style.maxWidth!==wrap){
      el.style.maxWidth=wrap;
      el.style.minWidth=wrap?'min-content':'';
      el.style.flexWrap=wrap?'wrap':'';
      el.style.rowGap=wrap?'.5em':'';
    }
    let rect=box.getBoundingClientRect();
    if(area&&rect.width>0&&rect.height>0){
      const previous=Number(box.dataset.fitScale)||1;
      const w=rect.width/previous,h=rect.height/previous;
      // Native drag travel is work area minus panel size. Give the wide
      // single row extra travel without shrinking ordinary layouts unnecessarily.
      // This is a ceiling only: never stretch a smaller panel to fill it.
      // Allow one physical pixel for Chromium's fractional CSS rounding.
      const share=single?7/8:0.95;
      // Retry may shrink the panel, never the native placement coordinate space.
      const reserve=viewport.value?.fitRetry===true?8:0;
      const panelLimit=(axis:number)=>Math.max(1,Math.floor((axis-reserve)*share)-1);
      const fit=preferences.value.ymcc.layout==='steamOs'
        ? Math.min(1,Math.max(1,area.width-reserve)/w,area.height/h)
        : Math.min(1,panelLimit(area.width)/w,panelLimit(area.height)/h);
      if(Math.abs(fit-previous)>0.000001){
        box.style.transformOrigin='top left';
        box.style.transform=fit<1?`scale(${fit})`:'';
        box.dataset.fitScale=String(fit);
        rect=box.getBoundingClientRect();
      }
    }
    const width=Math.ceil(rect.width),height=Math.ceil(rect.height);
    if(boardSize.value.width!==width||boardSize.value.height!==height)boardSize.value={width,height};
    try{options.onSize?.(width,height,Number(box.dataset.fitScale)||1);}catch(error){if(options.onError)options.onError(error);else throw error;}
  };
  const app=createApp({setup:()=>()=>{
    const appearance=preferences.value.ymcc;
    const v=viewport.value;
    // With a viewport the renderer owns fitting. Do not also zoom to the
    // parent width, which can be the previous HWND size during rotation.
    const panel=()=>h('div',{'data-hud-footprint':'',style:{display:'flex',width:'max-content'}},[
      h(MonitorHudTemplate,{appearance,fields:appearance.fields,data:data.value,viewportWidth:v?.workArea?.width??v?.width,fitSingleRow:!v,onLayout:measure})
    ]);
    // Keep the panel at the same depth so toggling the crosshair preserves
    // the FPS gate and measurements. The inner block supplies the fit width.
    if(!v||!appearance.crosshair||appearance.crosshair==='none')return h('div',[h('div',[panel()])]);
    const a=v.workArea??{left:0,top:0,width:v.width,height:v.height};
    const p=hudPlacement(a.width,a.height,boardSize.value.width,boardSize.value.height,appearance.position);
    if((appearance.layout==='rtssClassic'||appearance.layout==='steamOs')&&appearance.position===5){
      p.left=Math.floor((a.width-p.width)/2);
      p.top=0;
    }
    if(appearance.dragX!==undefined&&appearance.dragY!==undefined){p.left=Math.min(Math.max(0,a.width-boardSize.value.width),Math.round(appearance.dragX*a.width));p.top=Math.min(Math.max(0,a.height-boardSize.value.height),Math.round(appearance.dragY*a.height));}
    return h('div',{'data-monitor-scene':'',style:{position:'relative',width:v.width+'px',height:v.height+'px',pointerEvents:'none'}},[
      h('div',{'data-monitor-panel':'',style:{position:'absolute',left:(a.left+Math.min(p.left,Math.max(0,a.width-boardSize.value.width)))+'px',top:(a.top+Math.min(p.top,Math.max(0,a.height-boardSize.value.height)))+'px',width:a.width+'px',pointerEvents:'none'}},[panel()]),
      h(MonitorCrosshair,{kind:appearance.crosshair}),
    ]);
  }});
  const css=(MonitorHudTemplate as unknown as {__ymccHudCss?:string}).__ymccHudCss;
  const style=css?container.ownerDocument.createElement('style'):null;
  if(style){style.dataset.ymccHudStyle='owned';style.textContent=css!;container.ownerDocument.head.appendChild(style);}
  app.mount(container);
  if(win?.ResizeObserver&&options.onSize){observer=new win.ResizeObserver(measure);const el=container.querySelector('[data-monitor-hud]');if(el){observed=el;observer.observe(el);}}
  ageLease.accept(initialData);
  void nextTick(measure);
  return {
    update(next:HudDisplayPreferences,value:HudData):HudUpdateOutcome{
      if(disposed)return 'updated';
      let geometryChanged=false;
      // Packets are independently admitted at the client boundary. Repeated
      // display inputs need no second reconstruction of the saved preset banks.
      const previous=preferences.value;
      const appearance=sameHudDisplayInput(previous.ymcc,next?.ymcc)?previous:normalizeHudDisplayPreferences(next);
      const sample=boundedHudData(value);
      if(appearance!==previous&&!sameHudAppearance(previous.ymcc,appearance.ymcc)){
        const before=previous.ymcc,after=appearance.ymcc;
        // Color, tint and absolute raster opacity cannot change panel geometry.
        // Keep explicit measurement for composition/FPS/hide switches as well
        // as viewport/ResizeObserver events; no observer is re-created here.
        geometryChanged=!sameHudLayoutAppearance(before,after) ||
          before.hideUnavailable!==after.hideUnavailable || (before.fpsEmphasis!==false)!==(after.fpsEmphasis!==false);
        preferences.value=appearance;if(geometryChanged)void nextTick(measure);
      }
      ageLease.accept(sample);
      return appearance===previous?'reused':geometryChanged?'measuring':'updated';
    },
    setPlacement(p:HudDragPlacement){
      if(disposed||preferences.value.ymcc.layout==='steamOs')return;preferences.value={...preferences.value,ymcc:{...preferences.value.ymcc,dragX:p.dragX,dragY:p.dragY,...p}};
    },
    setViewport(next:HudViewport):boolean{
      if(disposed||!validHudViewport(next))return false;
      const old=viewport.value,a=old?.workArea,b=next.workArea;
      if(old?.fitRetry===next.fitRetry&&old?.width===next.width&&old?.height===next.height&&a?.left===b?.left&&a?.top===b?.top&&a?.width===b?.width&&a?.height===b?.height)return false;
      viewport.value={...next,...(b?{workArea:{...b}}:{})};void nextTick(measure);
      return true;
    },
    measure,
    dispose(){if(disposed)return;disposed=true;ageLease.dispose();observer?.disconnect();observer=null;app.unmount();style?.remove();},
  };
}
