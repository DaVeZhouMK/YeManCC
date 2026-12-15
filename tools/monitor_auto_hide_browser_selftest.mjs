// Shared renderer availability transitions: synthetic data only, no monitor acquisition.
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {replayLayout} from './fixtures/monitor_layout_replay.mjs';
const root=process.cwd();
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const entry=String.raw`import {mountMonitorHud} from './src/bridge/monitorHudRenderer.ts';import {makeHudFixture,normalizeMonitorOutput,HUD_METRICS} from './src/bridge/monitorHudModel.ts';
let sizes=0,prefs=normalizeMonitorOutput(),data=makeHudFixture();
const renderer=mountMonitorHud(document.querySelector('#surface'),{preferences:prefs,data,onSize:()=>++sizes});
window.__set=(layout,mode,hide=true)=>{
 prefs=normalizeMonitorOutput({ymcc:{layout,scale:2,hideUnavailable:hide,fields:Object.fromEntries(HUD_METRICS.map(m=>[m.id,m.id!=='clock'&&(m.id!=='fps'||mode==='fps-only'||mode==='full')]))}});
 data={...makeHudFixture(),stale:false,values:{},coreUsage:[],coreClocks:[],frameTimes:[]};
 if(mode==='zero'){data.values={cpuPower:0,batteryPower:0,gpuUsage:0};data.coreUsage=[0];}
 if(mode==='battery'){data.values={batteryPercent:75,batteryPower:-24};data.batteryPowerEstimated=true;}
 if(mode==='full')data=makeHudFixture();
 renderer.update(prefs,data);
};window.__repeat=()=>{for(let i=0;i<5;i++)renderer.update(prefs,{...data})};window.__sizes=()=>sizes;window.__metricCount=HUD_METRICS.filter(m=>m.id!=='clock').length;window.__selected=()=>Object.values(prefs.ymcc.fields).filter(Boolean).length;`;
const b=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,write:false,format:'iife',platform:'browser',plugins:[monitorHudVuePlugin(root)]});
const html='<!doctype html><meta charset="utf-8"><title>TEST ONLY — availability/auto-hide</title><style>body{margin:0;background:#293648}#surface{width:100%;box-sizing:border-box;padding:8px}</style><div id="surface"></div><script>'+b.outputFiles[0].text.replaceAll('</script','<\/script')+'</script>';
await replayLayout({variable:'YMCC_MONITOR_AUTO_HIDE_OUT',name:'auto-hide',receipt:'result.json',html},async ({browser,url})=>{
 const cases=[],errors=[];
const wait=()=>new Promise(r=>setTimeout(r,100));
 for(const width of [1280,1920]){
  const page=await browser.newPage({viewport:{width,height:1080}});page.on('pageerror',e=>errors.push(String(e)));await page.goto(url);
  for(const layout of ['corner','bar','capsule']){
   for(const mode of ['empty','fps-only','zero','battery','full','empty']){
    await page.evaluate(([l,m])=>__set(l,m),[layout,mode]);await wait();assert.equal(await page.locator('[data-monitor-hud]').count(),1);
    const selected=await page.evaluate(()=>__metricCount)-Number(mode!=='fps-only'&&mode!=='full');
    assert.equal(await page.evaluate(()=>__selected()),selected);
    const shape=await page.locator('[data-monitor-hud]').evaluate(el=>({text:el.textContent,visibility:getComputedStyle(el).visibility,width:el.getBoundingClientRect().width,groups:el.querySelectorAll('.hud-group').length,tiles:el.querySelectorAll('.hud-core-track').length}));
    if(mode==='empty'){assert.equal(shape.visibility,'hidden');assert(shape.width<=8);assert.equal(shape.groups,0);}
    if(mode==='fps-only'){
      assert.equal(shape.visibility,'visible');
      assert.deepEqual(await page.locator('[data-hud-metric]').evaluateAll(nodes=>nodes.map(n=>n.dataset.hudMetric)),['fps']);
      assert.equal(await page.locator('[data-hud-metric="fps"] strong').innerText(),'FPS');
    }
    if(mode==='zero'){assert.equal(shape.visibility,'visible');assert(shape.text.includes('0.0'));assert.equal(shape.tiles,1);assert(!shape.text.includes('—'));}
    if(mode==='battery'){assert(shape.text.includes('≈-24.0'));assert(shape.text.includes('75'));assert.equal(shape.groups,1);}
    if(mode==='full')assert.equal(shape.tiles,16);
    const previous=await page.evaluate(()=>__sizes());await page.evaluate(()=>__repeat());await wait();assert.equal(await page.evaluate(()=>__sizes()),previous,width+' '+layout+' '+mode+': same availability data must not trigger geometry churn');assert.equal(await page.evaluate(()=>__selected()),selected);cases.push({width,layout,mode,widthPx:shape.width});
   }
   await page.evaluate(l=>__set(l,'empty',false),layout);await wait();assert.equal(await page.locator('[data-monitor-hud]').evaluate(el=>getComputedStyle(el).visibility),'visible');assert((await page.locator('[data-monitor-hud]').textContent()).includes('—'));
  }
  await page.close();
 }
 assert.deepEqual(errors,[]);
 return {ok:true,cases,errors,scope:'shared renderer, synthetic transitions; no real battery/game/CPU benchmark'};
});
