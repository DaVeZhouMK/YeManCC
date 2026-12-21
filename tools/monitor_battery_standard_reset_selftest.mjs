// Exact screenshot field baseline + preset restoration + embedded battery.
// Shared production SFC/Settings, memory stubs and explicit data only; no I/O.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
import {withMonitorModelOutput,importMonitorBundle,monitorReportJson,resolveHwinfoBaseline} from './fixtures/hwinfo_fixture_output.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {launchBootBrowser} from './boot_modes_fixture/harness.mjs';
const root=process.cwd();
const explicit=process.env.YMCC_MONITOR_STANDARD_OUT;
const current=process.argv[2]==='--current-only';
const archive=process.argv[2]==='--archive-only';
assert(process.argv.length===((current||archive)?3:2),'Use [--current-only | --archive-only]');
let percent,preview;
if(!current){
const out=path.resolve(process.env.YMCC_MONITOR_STANDARD_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/standard-battery-preset-20261013');
percent=resolveHwinfoBaseline(path.join(out,'percent-browser/index.html'),'26c57d557230ed628ff6d48cf50cb21ee383f9aa09ab6b6bc6ff0c7a17e31035');
preview=resolveHwinfoBaseline(path.join(out,'preview/index.html'),'2b2690e56ed523d84293e7847b963b7167de4c5ff1f5009d754ae9e2a21b9e34');
}
const run=async dir=>{
const expected=['fps','fpsLimit','fps1','frametimeGraph','tdpLimit','cpuPower','cpuTemp','cpuUsage','cpuClock','cpuVoltage','cpuCores','gpuUsage','gpuBar','gpuPower','gpuTemp','gpuClock','vramUsed','ramUsed','vramUsageBar','ramUsageBar','batteryPercent','batteryBar','batteryPower','batteryTime'].sort();
const cases=[],geometry=[],errors=[];const keys=f=>Object.keys(f).filter(k=>f[k]).sort();
let layouts;
if(archive){
 // This pinned October page includes GPU voltage. Keep the independent 24-field check below.
 expected.push('gpuVoltage');
 expected.sort();
 layouts=[['corner','\u91CD\u70B9\u6A21\u5F0F'],['bar','\u6A2A\u5411\u4FE1\u606F\u6761'],['capsule','\u8F7B\u91CF\u80F6\u56CA']];
}else{
const {build}=createRequire(path.join(root,'package.json'))('esbuild');const b=await build({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/bridge/monitorHudModel.ts';"},bundle:true,platform:'node',format:'esm',write:false});const m=await importMonitorBundle(b,'battery-defaults');
layouts=m.HUD_LAYOUTS.map(item=>[item.value,item.label]);
if(current){
 expected.splice(expected.indexOf('fpsLimit'),1);
 assert.deepEqual(keys(m.hudDataPresetFields('standard')),expected);
 assert.deepEqual(['minimal','simple','standard','detailed'].map(id=>keys(m.hudDataPresetFields(id)).length),[3,20,23,39]);
 const fresh=m.normalizeMonitorOutput();
 assert.equal(fresh.ymccTemplate,'B');
 assert.equal(fresh.ymcc.dataPreset,'minimal');
 assert.equal(fresh.ymccTemplates.A.dataPreset,'simple');
 cases.push('current preset counts and distinct template defaults');
}else{
 assert.deepEqual(keys(m.hudDataPresetFields('standard')),expected);assert.deepEqual(['minimal','standard','detailed'].map(p=>keys(m.hudDataPresetFields(p)).length),[3,24,41]);cases.push('exact 24-field screenshot baseline, GPU voltage remains an optional detailed field and omits extra memory numbers/fan/io/time; minimal3 and detailed41');
}
for(const id of current?['minimal','simple','standard','detailed']:['minimal','standard','detailed']){const p=m.normalizeMonitorOutput({ymcc:{dataPreset:id,fields:m.hudDataPresetFields(id),layout:'capsule',scale:1.4},ymccCarrier:'steam-preferred',rtssTemplate:'L',rtssScale:140});p.ymcc.fields.cpuVoltage=!p.ymcc.fields.cpuVoltage;const round=m.normalizeMonitorOutput(JSON.parse(JSON.stringify(p)));assert.equal(round.ymcc.dataPreset,id);assert.deepEqual(round.ymcc.fields,p.ymcc.fields);round.ymcc.fields=m.hudDataPresetFields(round.ymcc.dataPreset);assert.deepEqual(keys(round.ymcc.fields),keys(m.hudDataPresetFields(id)));assert.equal(round.ymcc.layout,'capsule');assert.equal(round.ymcc.scale,1.4);assert.equal(round.ymccCarrier,'steam-preferred');assert.equal(round.rtssTemplate,'L');assert.equal(round.rtssScale,140);}
if(!current)assert.equal(m.normalizeMonitorOutput().ymcc.dataPreset,'standard');assert.equal(m.normalizeMonitorOutput({ymcc:{fields:m.hudDataPresetFields('minimal')}}).ymcc.dataPreset,'minimal');assert.equal(m.normalizeMonitorOutput({ymcc:{dataPreset:'invalid',fields:{batteryBar:false}}}).ymcc.fields.batteryBar,false);cases.push('preset identity survives custom edit/save/reload; reset fields only; legacy inference and explicit switches respected');
if(current){
 const result={ok:true,cases,presets:4,scope:'model-only',browserExecuted:false};
 if(dir)fs.writeFileSync(path.join(dir,'BATTERY-MODEL.json'),monitorReportJson(result),{flag:'wx'});
 console.log(JSON.stringify(result));
 return;
}
}
const modules=process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(root,'../../../Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps/node_modules');
const session=await launchBootBrowser(()=>createRequire(path.join(modules,'_battery.cjs'))('playwright').chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
const browser=session.browser;
let page;
const wait=ms=>new Promise(r=>setTimeout(r,ms||90));
try{page=await browser.newPage({viewport:{width:1920,height:1080}});page.on('pageerror',e=>errors.push(String(e)));
await page.route('**/*',route=>[percent,preview].some(file=>pathToFileURL(file).href===route.request().url())?route.continue():route.abort());
await page.goto(pathToFileURL(percent).href);await page.waitForFunction(()=>window.__set);const board=page.locator('[data-monitor-hud]');
for(const layout of ['corner','bar','capsule'])for(const scale of [1,1.4,2]){
 await page.evaluate(([layout,scale])=>window.__set(['batteryPercent','batteryPower','batteryTime'],{batteryPercent:76},{layout,scale}),[layout,scale]);await wait();const plain=await board.locator('[data-hud-metric="batteryPercent"]').evaluate(el=>({h:el.getBoundingClientRect().height,line:el.querySelector('.hud-number').getBoundingClientRect().height,font:getComputedStyle(el.querySelector('.hud-number')).fontSize}));
 for(const value of [0,25,76,100,76.5,null]){await page.evaluate(([layout,scale,value])=>window.__set(['batteryPercent','batteryBar','batteryPower','batteryTime'],{batteryPercent:value},{layout,scale}),[layout,scale,value]);await wait();const state=await board.locator('[data-hud-metric="batteryPercent"]').evaluate(el=>{const t=el.querySelector('.hud-battery-track'),v=el.querySelector('.hud-battery-value'),r=el.getBoundingClientRect(),q=t.getBoundingClientRect();return {height:r.height,line:q.height,font:getComputedStyle(v).fontSize,text:v.innerText,duplicate:el.querySelectorAll('.hud-number').length,fill:t.querySelector('i')?.style.width??null,box:{l:q.left,r:q.right,t:q.top,b:q.bottom},valueBox:v.getBoundingClientRect().toJSON()};});assert.equal(state.text,value===null?'—':value.toFixed(0)+'%');assert.equal(state.fill,value===null?null:value+'%');assert.equal(state.duplicate,0);assert.equal(state.font,plain.font);assert(Math.abs(state.line-plain.line)<1);assert(state.valueBox.left>=state.box.l&&state.valueBox.right<=state.box.r);if(layout!=='capsule')assert(Math.abs(state.height-plain.h)<1);geometry.push({layout,scale,value,plain,state});}
}
cases.push('embedded numeric and fill exact at 0/25/76/100/76.5/unknown; 3 layouts x 3 scales, same font and line height, no duplicate text');
await page.evaluate(()=>window.__set(['batteryPercent','batteryBar'],{batteryPercent:76},{stale:true}));await wait();assert.equal(await board.locator('.hud-battery-value').innerText(),'—');assert.equal(await board.locator('.hud-battery-track i').count(),0);await page.evaluate(()=>window.__set(['batteryBar'],{batteryPercent:76}));await wait();assert.equal(await board.locator('.hud-battery-value').count(),0);assert.equal(await board.locator('.hud-battery-track i').getAttribute('style'),'width: 76%;');await page.evaluate(()=>window.__set(['batteryPercent'],{batteryPercent:76}));await wait();assert.equal(await board.locator('.hud-battery-track').count(),0);assert.match(await board.innerText(),/76\s*%/);cases.push('stale/unknown is not zero; graphic-only has no numeric, numeric-only stays text');
for(const width of [1920,1280]){await page.setViewportSize({width,height:width===1920?1080:720});await page.goto(pathToFileURL(preview).href);await page.waitForFunction(()=>window.__fixture?.settings?.rtss?.monitorOutput?.ymcc?.dataPreset==='standard');await page.waitForSelector('[data-monitor-hud]');assert.deepEqual(await page.locator('[data-hud-metric]').evaluateAll(ns=>ns.map(n=>n.dataset.hudMetric).sort()),expected);
 for(const [id,label,count]of [['minimal','精简',3],['standard','标准',expected.length],['detailed','详细',41]]){
  await page.getByRole('button',{name:label,exact:true}).click();await page.waitForFunction(([id,count])=>{const p=window.__fixture.settings.rtss.monitorOutput;return p.ymcc.dataPreset===id&&Object.values(p.ymcc.fields).filter(Boolean).length===count;},[id,count]);const before=await page.evaluate(()=>JSON.parse(JSON.stringify(window.__fixture.settings.rtss.monitorOutput)));await page.getByRole('tab',{name:/CPU/}).click();await page.locator('[data-field="cpuVoltage"] [role="switch"]').click();await page.waitForFunction(value=>window.__fixture.settings.rtss.monitorOutput.ymcc.fields.cpuVoltage!==value,before.ymcc.fields.cpuVoltage);const reset=page.getByRole('button',{name:'重置为预设',exact:true});assert.match(await reset.getAttribute('title'),new RegExp(label));await reset.click();await page.waitForFunction(count=>Object.values(window.__fixture.settings.rtss.monitorOutput.ymcc.fields).filter(Boolean).length===count,count);assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput),before);cases.push(width+' '+label+' custom -> reset remembers selected preset and leaves non-field settings untouched');
 }
 await page.getByRole('button',{name:'标准',exact:true}).click();await page.waitForFunction(n=>Object.values(window.__fixture.settings.rtss.monitorOutput.ymcc.fields).filter(Boolean).length===n,expected.length);
 for(const [layout,label]of layouts){const dd=page.locator('.monitor-select-grid .dd-trigger').last();await dd.click();await page.locator('.dd-option').filter({hasText:label}).click();await page.waitForFunction(layout=>window.__fixture.settings.rtss.monitorOutput.ymcc.layout===layout,layout);await wait(180);assert.deepEqual(await page.locator('[data-hud-metric]').evaluateAll(ns=>ns.map(n=>n.dataset.hudMetric).sort()),expected);assert.equal(await page.locator('[data-hud-metric="batteryBar"] .hud-battery-value').innerText(),'76%');if(explicit)await page.locator('[data-monitor-hud]').screenshot({path:path.join(dir,'standard-'+width+'-'+layout+'.png')});cases.push(width+' '+layout+' uses identical standard'+expected.length+' with embedded battery');}
}
assert.deepEqual(errors,[]);if(explicit)fs.writeFileSync(path.join(dir,'RESULT.json'),monitorReportJson({ok:true,cases,geometry,errors,scope:archive?'Archived UI only, synthetic readings':'Production model, shared SFC and settings in isolated browser; explicitly synthetic readings and in-memory persistence. No deployment, physical sensor/controller/game, CPU measurement.'}),{flag:'wx'});console.log(JSON.stringify({ok:true,cases:cases.length,archive,standardFields:expected.length,batteryMeasurements:geometry.length,errors}));
}catch(e){if(explicit)await page?.screenshot({path:path.join(dir,'failure.png'),fullPage:true});throw e;}finally{await session.close();}
};
if(current)await withMonitorModelOutput(explicit,'battery-defaults',run);
else await withBrowserFixtureOutput(explicit,run);
