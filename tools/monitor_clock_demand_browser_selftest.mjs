// Render frozen/current shared Vue HUDs. Only headless offline pages are opened.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';import {createServer} from 'node:http';import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {workspaceChromium,launchBootBrowser} from './boot_modes_fixture/harness.mjs';
const root=process.cwd(),current=process.argv[2]==='--current-only';
assert.equal(process.argv.length,current?3:2,'Usage: monitor_clock_demand_browser_selftest.mjs [--current-only]');
const sides=current?['after']:['before','after'];
const task=path.resolve(process.env.YMCC_CLOCK_DEMAND_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-clock-demand-20261016');
const baseline=path.join(task,'before');
if(!current){
 const workspace=fs.realpathSync('../../..')+path.sep;
 if(!baseline.startsWith(workspace))throw Error('Baseline outside workspace');
 for(const file of ['bridge/monitorHudRenderer.ts','bridge/monitorHudModel.ts','components/MonitorHudTemplate.vue']){
  const input=path.join(baseline,'src',file);
  if(!fs.existsSync(input)||!fs.realpathSync(input).startsWith(workspace)||fs.realpathSync(input)===fs.realpathSync(path.join(root,'src',file)))
   throw Error('Missing independent workspace baseline: '+file+'; use --current-only for current validation');
 }
}
await withBrowserFixtureOutput(undefined,async out=>{
const{build}=createRequire(root+'/package.json')('esbuild'),htmls={},pins={},pairs=[],errors=[];const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
for(const side of sides){const base=side==='before'?baseline:root;const sourcePlugin={name:'clock-browser-'+side,setup(b){b.onResolve({filter:/^@\//},a=>({path:path.join(base,'src',a.path.slice(2)+(/\.[a-z]+$/i.test(a.path)?'':'.ts'))}));b.onLoad({filter:/\.vue$/},a=>{
 const file=path.relative(base,a.path).replaceAll('\\','/');
 (pins[side]??={})[file]=hash(fs.readFileSync(a.path));
 // Let the shared production SFC plugin perform the compilation.
});b.onLoad({filter:/\.ts$/},a=>{let text=fs.readFileSync(a.path,'utf8');(pins[side]??={})[path.relative(base,a.path).replaceAll('\\','/')]=hash(text);if(a.path.endsWith('monitorHudModel.ts')){assert.equal(text.split('clockFormatter.format(now)').length,2);text=text.replace('clockFormatter.format(now)','(++globalThis.__clockBrowserFormats,clockFormatter.format(now))');}return{contents:text,loader:'ts',resolveDir:path.dirname(a.path)};});}};
 const entry=`import {mountMonitorHud} from ${JSON.stringify(path.join(base,'src/bridge/monitorHudRenderer.ts'))};import {normalizeMonitorOutput,hudFromUniformSnapshot,HUD_METRICS} from ${JSON.stringify(path.join(base,'src/bridge/monitorHudModel.ts'))};import {nextTick} from 'vue';
 let now=200000;Date.now=()=>now;let owner=null;const el=document.getElementById('surface');
 const view=at=>({schema:1,session:1,generation:1,seq:at,collectedAt:at,source:'snapshot',hwDown:false,topActive:true,fpsActive:true,heartbeatAt:at,hwinfoOkAt:at,top:{ts:at,hwDown:false,tdpW:30,tempC:65,freqMhz:4000,cpuUsage:20,cpuUsageValid:true,cpuUsageTs:at,coreUsage:[10,20,30,40],coreLabels:['CPU1','CPU2','CPU3','CPU4'],coreUsageTs:at,hasBattery:false,gpuSelectionPresent:true,gpuName:'Fixture GPU',gpuUsagePct:75,gpuPowerW:200,gpuClockMhz:2000,gpuTempC:60,physicalMemoryUsedMb:8000,physicalMemoryAvailableMb:8000,physicalMemoryTotalMb:16000,physicalMemoryLoadPct:50,gpuMemoryUsedMb:4000,gpuMemoryTotalMb:16000,gpuMemoryAvailableMb:12000,gpuMemoryLoadPct:25},fps:{ts:at,fps:120,fps1:90,fps1Source:'hwinfo-presented-1percent-low',fps1ObservedAt:Math.floor(at/1000)*1000,fps1ValidUntil:Math.floor(at/1000)*1000+5000,fps1PollPeriodMs:1000,gpu:75,packagePower:30,pid:2077,processCreated:'123456789',game:'fixture',fpsSource:'rtss',fpsObservedAt:at,fpsValidUntil:at+5000,fpsPollPeriodMs:0,frametime:8.3,frameTimeSource:'rtss-current-frame',frameTimeTs:at,frameTimeValidUntil:at+5000,frameTimePollPeriodMs:0,frameTimes:[8,8.3,8.1,8.3]}});
 window.configure=async(layout,clock,width=1920,fallback=false)=>{owner?.dispose();now=200000;el.style.width=width+'px';const fields=Object.fromEntries(HUD_METRICS.map(m=>[m.id,m.id==='clock'?clock:layout==='bar'?['fps','cpuPower','cpuTemp'].includes(m.id):true]));const prefs=normalizeMonitorOutput({enabled:true,output:'ymcc',ymcc:{layout,fields,dataPresetVersion:1,underlayPreset:'none',scale:1}});globalThis.__clockBrowserFormats=0;const data=hudFromUniformSnapshot(view(now),now,null,clock);owner=mountMonitorHud(el,fallback?{preferences:prefs}:{preferences:prefs,data});await nextTick();if(!fallback)for(const delta of [1000,2000,3000]){now=200000+delta;owner.update(prefs,hudFromUniformSnapshot(view(now),now,null,clock));await nextTick();}await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));await nextTick();return{formats:globalThis.__clockBrowserFormats,clockNodes:el.querySelectorAll('[data-hud-metric="clock"]').length,text:el.innerText};};window.closeHud=()=>owner?.dispose();window.ready=true;`;
 const built=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,write:false,format:'iife',platform:'browser',nodePaths:[path.join(root,'node_modules')],plugins:[sourcePlugin,monitorHudVuePlugin(root)]});htmls[side]='<!doctype html><html><head><style>html,body{margin:0;background:#263041}#surface{position:relative;width:1920px;min-height:700px}</style></head><body><div id="surface"></div><script>globalThis.__clockBrowserFormats=0;</script><script>'+built.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script></body></html>';
}
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end(htmls[req.url?.includes('before')?'before':'after']);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let session;
const shape=page=>page.locator('[data-monitor-hud]').evaluate(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return{text:el.innerText,width:r.width,height:r.height,color:s.color,background:s.backgroundColor,zoom:s.zoom,metrics:[...el.querySelectorAll('[data-hud-metric]')].map(e=>[e.dataset.hudMetric,e.innerText]),curves:[...el.querySelectorAll('polyline')].map(e=>e.getAttribute('points'))};});
try{
 session=await launchBootBrowser(workspaceChromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
 const browser=session.browser;
 const pages={};for(const side of sides){const page=pages[side]=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});page.on('pageerror',error=>errors.push(side+': '+error));await page.goto('http://127.0.0.1:'+server.address().port+'/'+side);await page.waitForFunction(()=>window.ready);}
 if(current){
  const page=pages.after;
  for(const layout of ['singleRow','rtssClassic','verticalLedger','capsule','evaWide','evaTall','cyberWide','cyberTall']){
   for(const clock of [false,true]){
    const work=await page.evaluate(([layout,clock])=>window.configure(layout,clock),[layout,clock]);
    const hud=page.locator('[data-monitor-hud]');
    assert.equal(await hud.getAttribute('data-hud-layout'),layout);
    assert.equal(work.formats,clock?4:0,layout+' formats '+clock);
    const visible=await hud.evaluate(el=>[...el.querySelectorAll('[data-hud-metric="clock"],text')].some(node=>/[0-9]{2}:[0-9]{2}/.test(node.textContent)));
    assert.equal(visible,clock,layout+' clock '+clock);
    pairs.push({layout,clock,formats:work.formats});
   }
  }
  for(const clock of [false,true]){
   const work=await page.evaluate(clock=>window.configure('capsule',clock,1280,true),clock);
   assert.equal(work.formats,clock?2:0,'fallback '+clock);
   pairs.push({fallback:true,clock,formats:work.formats});
  }
 }else{
 for(const layout of ['corner','capsule','bar','circuit','neon'])for(const clock of [false,true]){const work={};for(const side of sides)work[side]=await pages[side].evaluate(([layout,clock])=>window.configure(layout,clock),[layout,clock]);assert.equal(work.after.clockNodes,clock?1:0);assert.equal(work.after.formats,clock?4:0);assert.equal(work.before.formats,4);assert.deepEqual(await shape(pages.after),await shape(pages.before));const pixels={};for(const side of sides)pixels[side]=hash(await pages[side].locator('[data-monitor-hud]').screenshot());assert.equal(pixels.after,pixels.before,layout+'/'+clock);pairs.push({layout,clock,formats:{before:work.before.formats,after:work.after.formats},pixelHash:pixels.after});}
 for(const side of sides)await pages[side].evaluate(()=>window.configure('circuit',true,1280));assert.deepEqual(await shape(pages.after),await shape(pages.before));pairs.push({layout:'circuit',clock:true,width:1280,geometryMatched:true});
 for(const clock of [false,true]){const work={};for(const side of sides)work[side]=await pages[side].evaluate(clock=>window.configure('corner',clock,1920,true),clock);assert.deepEqual(await shape(pages.after),await shape(pages.before));assert.equal(work.before.formats,2);assert.equal(work.after.formats,clock?2:0);pairs.push({fallback:true,clock,formats:{before:work.before.formats,after:work.after.formats}});}
 }
 for(const page of Object.values(pages))await page.evaluate(()=>window.closeHud());assert.deepEqual(errors,[]);
}finally{try{await session?.close()}finally{await new Promise(resolve=>server.close(resolve))}}
for(const side of sides)for(const[file,pin]of Object.entries(pins[side]))
 assert.equal(hash(fs.readFileSync(path.join(side==='before'?baseline:root,file))),pin,'Changed tested renderer source: '+file);
const result={ok:true,pairs:pairs.length,checks:pairs,errors,sourcePins:pins,currentOnly:current,scope:'Offline Vue renderer with synthetic snapshots. Clock/freshness time is virtual; no desktop, native preview window, game or CPU percentage benchmark.'};fs.writeFileSync(path.join(out,'CLOCK-BROWSER-RESULT.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({ok:true,currentOnly:current,pairs:pairs.length,errors},null,2));
});
