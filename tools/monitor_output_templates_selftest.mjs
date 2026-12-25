// Offline template/model/three-way output tests. No native, Steam, game or sensors.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root = process.cwd(), req = createRequire(path.join(root, 'package.json'));
await withHwinfoFixtureOutput(process.env.YMCC_MONITOR_MODEL_OUT, 'hud-templates', async out => {
const layouts = ['corner', 'bar', 'capsule'];
const outputs = ['model-under-test.mjs', 'OFF-FAILURE-BOUNDARIES.json', 'TEMPLATE-MODEL-SELFTEST.json',
  ...layouts.map(layout => 'ymcc-' + layout + '.json')];
for (const name of outputs) {
  if (fs.lstatSync(path.join(out, name), {throwIfNoEntry:false})) {
    throw Error('Template fixture requires fresh output: ' + name);
  }
}
const write = (name, content) => fs.writeFileSync(path.join(out, name), content, {flag:'wx'});
const { build } = req('esbuild');
const bundle = await build({ stdin: { contents: `export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/monitorOutputCoordinator.ts';`, resolveDir: root, loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', write: false });
write('model-under-test.mjs', bundle.outputFiles[0].text);
const m = await import(pathToFileURL(path.join(out, 'model-under-test.mjs')));
const cases = []; const check = (label, fn) => { fn(); cases.push(label); };
const defaults = m.normalizeMonitorOutput({ymccTemplate:'A'}); // Full bank A fixture; default B is covered by monitor_templates_selftest.
check('Seven instruments retain each bank, display wire and fields; removed styles migrate without changing demand',()=>{
 const instruments=['singleRow','verticalLedger','capsule','evaWide','evaTall','cyberWide','cyberTall'];
 assert.deepEqual(m.HUD_LAYOUTS.filter(l=>l.value!=='rtssClassic').map(l=>l.value),instruments);
 const fields=m.hudDataPresetFields('minimal');
 for(const [raw,expected] of [...instruments.map(k=>[k,k]),['cinema','singleRow'],['honeycomb','capsule'],['transparent','capsule']]){
  const p=m.normalizeMonitorOutput({ymccTemplate:'A',ymcc:{layout:raw,scale:1,fields},ymccTemplates:{B:{layout:raw,scale:1.4,fields}}});
  const b=m.switchMonitorHudTemplate(p,'B');assert.equal(b.ymcc.layout,expected);assert.equal(b.ymcc.scale,1.4);
  const a=m.switchMonitorHudTemplate(b,'A');assert.equal(a.ymcc.layout,expected);assert.equal(a.ymcc.scale,1);
  const exported=m.monitorTemplateDocument(a);assert.equal(exported.sampleDataIncluded,false);
  const restored=m.normalizeMonitorOutput(JSON.parse(JSON.stringify(exported.preferences)));
  assert.equal(restored.ymccTemplates.B.layout,expected);assert.equal(m.normalizeHudDisplayPreferences(restored).ymcc.layout,expected);
  assert.deepEqual(restored.ymcc.fields,fields);assert.deepEqual(m.hudNativeDemand(m.hudLayoutFields(restored.ymcc)),m.hudNativeDemand(fields));
 }
 assert.equal(m.normalizeMonitorOutput().ymcc.layout,'capsule');
});
check('Retired peak graph is discarded; legacy extra category migrates into battery',()=>{
 const old=m.normalizeMonitorOutput({ymcc:{fields:{cpuPeakBar:true},fieldGroup:'附加'}});
 assert.equal(Object.hasOwn(old.ymcc.fields,'cpuPeakBar'),false);assert.equal(old.ymcc.fieldGroup,'电池');
 assert(!m.HUD_METRICS.some(x=>x.id==='cpuPeakBar'));assert(!m.HUD_PERCENT_GRAPHS.some(x=>x.id==='cpuPeakBar'));
});
check('Text defaults 120 percent, admits 300 and clamps both banks at 400; individual values retain 300',()=>{
 const p=m.normalizeMonitorOutput({ymccTemplate:'A',ymcc:{textScale:3,valueScales:{fps:3}},ymccTemplates:{B:{textScale:9,valueScales:{cpuPower:3}}}});
 assert.equal(defaults.ymcc.textScale,1.2);assert.equal(p.ymcc.textScale,3);assert.equal(p.ymcc.valueScales.fps,3);
 const b=m.switchMonitorHudTemplate(p,'B');assert.equal(b.ymcc.textScale,4);assert.equal(b.ymcc.valueScales.cpuPower,3);
 const a=m.switchMonitorHudTemplate(b,'A');assert.equal(a.ymcc.textScale,3);assert.equal(a.ymcc.valueScales.fps,3);
 assert.deepEqual(m.HUD_TEMPLATES.map(x=>x.label),['A模板','B模板']);
});
check('CPU metadata and selected GPU identity survive the common display wire; absent GPU clears',()=>{
 const snapshot={top:{gpuName:'Selected GPU',gpuSelectionPresent:true}};
 const data=m.hudFromUniformSnapshot(snapshot,10000,null,false,'CPU metadata');
 const wire=m.boundedHudData(data);assert.equal(wire.cpuName,'CPU metadata');assert.equal(wire.gpuName,'Selected GPU');
 assert.equal(m.hudFromUniformSnapshot({top:{...snapshot.top,gpuSelectionPresent:false}},10000,null,false,'CPU').gpuName,'');
 assert.equal(m.hudFromUniformSnapshot(null,10000,null,false).gpuName,'');
});

check('Auto-hide defaults on; explicit false and true survive normalization',()=>{
 assert.equal(defaults.ymcc.hideUnavailable,true);
 for(const value of [false,true]){const saved=m.normalizeMonitorOutput({ymcc:{hideUnavailable:value}});assert.equal(saved.ymcc.hideUnavailable,value);assert.equal(m.normalizeMonitorOutput(saved).ymcc.hideUnavailable,value);}
 for(const value of [undefined,null,0,'false'])assert.equal(m.normalizeMonitorOutput({ymcc:{hideUnavailable:value}}).ymcc.hideUnavailable,true);
});
check('RTSS retains three templates with safe old-preference/default normalization', () => {
  assert.deepEqual(m.RTSS_MONITOR_TEMPLATES.map(x=>x.value),['W','L','J']);
  for(const choice of ['W','L','J'])assert.equal(m.normalizeMonitorOutput({rtssTemplate:choice}).rtssTemplate,choice);
  assert.equal(m.normalizeMonitorOutput({rtssTemplate:'off'}).rtssTemplate,'W');
});
check('Template A uses the single row with the simple preset and Tasha', () => {
  assert.equal(defaults.output, 'ymcc'); assert.equal(defaults.ymcc.layout, 'singleRow'); assert.equal(defaults.ymcc.opacity, .8);
  assert(defaults.ymcc.fields.cpuCores); assert(defaults.ymcc.fields.gpuBar);
  assert.equal(defaults.ymcc.dataPreset,'simple');assert.equal(defaults.ymcc.underlayPreset,'ac8-pink');assert.equal(defaults.ymcc.underlayOpacity,.25);assert.equal(defaults.ymcc.fpsEmphasis,true);
  assert.equal(Object.values(defaults.ymcc.fields).filter(Boolean).length,20);assert.deepEqual(defaults.ymcc.fields,m.hudDataPresetFields('simple'));
  assert.deepEqual(m.HUD_DATA_PRESETS.map(p=>p.label),['精简','简约','标准','详细']);
  for(const id of ['fpsLimit','frametime','cpuUsage','cpuUsageBar','cpuVoltage','gpuTemp','gpuVoltage','fanSpeed','fanSpeedBar','ramUsed','vramUsed','clock','netDown','diskRead'])assert.equal(defaults.ymcc.fields[id],false,id);
});
check('Exactly two public display outputs; each metric has unique stable ID', () => {
  assert.deepEqual(m.MONITOR_OUTPUTS.map(x => x.value), ['desktop', 'rtss']);
  assert.equal(new Set(m.HUD_METRICS.map(x => x.id)).size, m.HUD_METRICS.length); assert.equal(m.HUD_METRICS.length, 40);
});
check('Legacy Steam choices migrate to the public desktop output, shared HUD appearance is preserved', () => {
  const old=m.normalizeMonitorOutput({output:'steam',enabled:false,ymcc:{crosshair:'dot',scale:1.4}}),next=m.selectableMonitorOutput(old);
  assert.equal(next.output,'ymcc');assert.equal(next.ymccCarrier,'desktop');assert.equal(next.enabled,false);assert.deepEqual(next.ymcc,old.ymcc);assert.equal(m.monitorOutputChoice(next),'desktop');
  const desktop=m.selectableMonitorOutput({output:'ymcc',ymccCarrier:'desktop'});assert.equal(m.monitorOutputChoice(desktop),'desktop');const classic=m.selectableMonitorOutput({output:'rtss'});
  assert.equal(m.monitorOutputChoice(classic),'desktop');
  assert.equal(classic.ymcc.layout,'rtssClassic');
  assert.notEqual(m.monitorHudChoiceContext(desktop),m.monitorHudChoiceContext(classic));
  assert.equal(m.monitorHudChoiceContext(classic),m.monitorHudChoiceContext(m.selectableMonitorOutput(classic)));
});
for(const bank of ['A','B'])for(const visibility of ['game-running','game-focused','always']){
 check('Classic timing remains shared through switch, reset and reload '+bank+' '+visibility,()=>{
  let prefs=m.normalizeMonitorOutput({output:'rtss',ymccTemplate:bank,ymccVisibility:visibility,ymcc:{visibility:'always'}});
  assert.equal(prefs.ymcc.layout,'rtssClassic');
  const scope=m.monitorHudChoiceContext(prefs);
  for(const target of [bank==='A'?'B':'A',bank]){
   prefs=m.switchMonitorHudTemplate(JSON.parse(JSON.stringify(prefs)),target);
   assert.equal(prefs.ymccVisibility,visibility);
   assert.equal(prefs.ymcc.visibility,visibility);
  }
  assert.equal(prefs.ymcc.layout,'rtssClassic');
  assert.notEqual(m.monitorHudChoiceContext(prefs),scope);
  const reset=m.normalizeMonitorOutput(JSON.parse(JSON.stringify(m.resetMonitorHudTemplate(prefs))));
  assert.equal(reset.ymccVisibility,visibility);
  assert.equal(reset.ymcc.visibility,visibility);
 });
}
check('Detailed defaults omit clock; migration is one-time and preserves later choices',()=>{
 assert.equal(m.hudDataPresetFields('detailed').clock,false);
 const oldFields=Object.fromEntries(m.HUD_METRICS.map(metric=>[metric.id,true]));
 const migrated=m.normalizeMonitorOutput({ymcc:{dataPreset:'detailed',fields:oldFields,dataPresetFields:{detailed:oldFields}}});
 assert.equal(migrated.ymcc.fields.clock,false);assert.equal(migrated.ymcc.dataPresetFields.detailed.clock,false);
 assert.equal(Object.values(migrated.ymcc.fields).filter(Boolean).length,m.HUD_METRICS.length-1);
 migrated.ymcc.fields.clock=true;migrated.ymcc.dataPresetFields.detailed.clock=true;
 const saved=m.normalizeMonitorOutput(migrated);assert.equal(saved.ymcc.fields.clock,true);assert.equal(saved.ymcc.dataPresetFields.detailed.clock,true);
 const hidden=m.selectableMonitorOutput({output:'ymcc',ymccCarrier:'steam-preferred',ymcc:{underlayPreset:'tifa',scale:2}});
 assert.equal(hidden.ymccCarrier,'desktop');assert.equal(hidden.ymcc.scale,2);assert.equal(hidden.ymcc.underlayPreset,'tifa');
});
for (const metric of m.HUD_METRICS) check('Independent toggle: ' + metric.id, () => {
  const raw = structuredClone(defaults); raw.ymcc.fields[metric.id] = !raw.ymcc.fields[metric.id]; const result = m.normalizeMonitorOutput(raw);
  assert.equal(result.ymcc.fields[metric.id], raw.ymcc.fields[metric.id]);
  for (const other of m.HUD_METRICS.filter(x => x.id !== metric.id)) assert.equal(result.ymcc.fields[other.id], defaults.ymcc.fields[other.id]);
});
check('Clamps malformed appearance, ignores unknown IDs, deep-copies nested fields', () => {
  const result = m.normalizeMonitorOutput({ output: 'bad', enabled: 'false', rtssScale: Infinity, ymcc: { scale: -1, opacity: 2, saturation: NaN, position: 99, radius: 50, fields: { fps: false, cpuCores: true, malware: true } } });
  assert.equal(result.ymcc.scale, .2); assert.equal(result.ymcc.opacity, 1); assert.equal(result.ymcc.saturation, 1); assert.equal(result.ymcc.position, 1); assert.equal(result.ymcc.radius, 18);
  assert.equal(result.ymcc.fields.fps, false); assert(!('malware' in result.ymcc.fields)); assert.equal(result.enabled, true);
  result.ymcc.fields.cpuPower = false; assert.equal(defaults.ymcc.fields.cpuPower, true);
});
check('Bounded child admission caps arrays and preserves invalid gaps without fake zeros', () => {
  const raw=m.makeHudFixture();raw.coreUsage=Array(1000).fill(32);raw.coreUsage[1]=NaN;raw.coreUsage[2]=-1;raw.coreClocks=Array(1000).fill(4.35);raw.frameTimes=Array(1000).fill(8.5);
  const data=m.boundedHudData(raw);assert.equal(data.coreUsage.length,128);assert.equal(data.coreClocks.length,128);assert.equal(data.frameTimes.length,120);assert.equal(data.coreUsage[1],null);assert.equal(data.coreUsage[2],null);assert.equal(data.coreUsage[0],32);
});
check('Packet admission copies values, bounds clock strings and rejects non-number readings', () => {
  const raw=m.makeHudFixture();raw.values.clock='x'.repeat(1000);raw.values.fps='117';raw.values.gpuPower=Infinity;raw.values.batteryPower=-32;
  const data=m.boundedHudData(raw);assert.equal(data.values.clock.length,16);assert.equal(data.values.fps,null);assert.equal(data.values.gpuPower,null);assert.equal(data.values.batteryPower,-32);assert.notEqual(data.values,raw.values);assert.notEqual(data.coreUsage,raw.coreUsage);
});
check('Expired packet admission cannot keep numbers or charts visually alive', () => {
  const data=m.boundedHudData(m.makeHudFixture(),true);assert.equal(data.stale,true);assert.equal(m.hudValue(data,'fps'),'—');
});
check('Missing actual data is not fixture or synthetic frametime', () => {
  const data = m.hudFromUniformSnapshot(null, 10000); assert.equal(data.source, 'ymcc-uniform'); assert.equal(m.hudValue(data, 'fps'), '—'); assert.equal(m.hudValue(data, 'frametime'), '—'); assert.deepEqual(data.coreUsage, []);
});
const snapshot = { schema: 1, session: 1, generation: 1, seq: 1, collectedAt: 9990, hwDown: false,
  top: { ts: 9900, tdpW: 28, tempC: 60, freqMhz: 4300, cpuUsage: 0, gpuPowerW: 90, gpuClockMhz: 2100, hasBattery: false, chargeW: 0, batteryPercent: -1, remainMin: -1, hwDown: false },
  fps: { ts: 9990, pid: 42, processCreated: '42', fpsSource:'hwinfo-presented', fpsObservedAt:9990, fps: 120, fps1: 90, gpu: 81 } };
check('Maps existing uniform fields with correct units; valid zero preserved', () => {
  const data = m.hudFromUniformSnapshot(snapshot, 10000); assert.equal(m.hudValue(data, 'fps'), '120'); assert.equal(m.hudValue(data, 'cpuClock'), '4.30'); assert.equal(m.hudValue(data, 'cpuUsage'), '0'); assert.equal(m.hudValue(data, 'batteryPercent'), '—'); assert.equal(m.hudValue(data, 'gpuTemp'), '—');
});
check('Each payload uses its own freshness; later FPS does not revive stale CPU', () => {
  const data = m.hudFromUniformSnapshot({ ...snapshot, top: { ...snapshot.top, ts: 1000 } }, 10000); assert.equal(m.hudValue(data, 'cpuTemp'), '—'); assert.equal(m.hudValue(data, 'fps'), '120');
  const stale = m.hudFromUniformSnapshot(snapshot, 16000); assert(stale.stale); assert.equal(m.hudValue(stale, 'gpuUsage'), '—');
});
check('Hardware loss does not renew the last confirmed FPS; battery signed power preserved', () => {
  const down={ ...snapshot, hwDown: true };
  assert.equal(m.hudValue(m.hudFromUniformSnapshot(down, 10000), 'fps'), '120');
  assert.equal(m.hudValue(m.hudFromUniformSnapshot(down, 16000), 'fps'), '—');
  assert.equal(m.hudValue(m.hudFromUniformSnapshot(snapshot, 9000), 'cpuTemp'), '—');
  const data = m.hudFromUniformSnapshot({ ...snapshot, top: { ...snapshot.top, hasBattery: true, batteryPercent: 74, chargeW: -12.5, remainMin: 80 } }, 10000);
  assert.equal(m.hudValue(data, 'batteryPower'), '-12.5');
});
check('Export contains preferences only, never fixture readings or sensor providers', () => {
  const doc = m.monitorTemplateDocument(defaults);
  assert.equal(doc.dataSource, 'ymcc-uniform-only'); assert.equal(doc.sampleDataIncluded, false);
  assert(!('values' in doc)); assert(!JSON.stringify(doc).includes('Provider'));
});
check('Null/NaN/out-of-range meters stay bounded without changing readings', () => {
  assert.equal(m.percentBar(NaN), 0); assert.equal(m.percentBar(null), 0); assert.equal(m.percentBar(140), 100); assert.equal(m.percentBar(-2), 0);
});
const ovlPath = path.join(root, 'PowerControl/RTSS-Overlays/YeManOBS-W-1.ovl'); const ovl = fs.readFileSync(ovlPath, 'latin1');
check('W retains 74 layers, hardware aliases and actual 8/16 CPU load graphs with four additional FPS sources', () => {
  assert.match(ovl, /Sources=84/); assert.match(ovl, /Layers=74/); assert.match(ovl, /\[Layer39\][\s\S]*?<G=CPU1 usage/); assert.match(ovl, /\[Layer40\][\s\S]*?<G=CPU16 usage>/);
  assert.match(ovl, /Name=Core 0 Clock/); assert.match(ovl, /Name=P-core 0 Clock/); assert.match(ovl, /<G=GPU D3D Usage/); assert.match(ovl, /Name=HWFrameTime/); assert.match(ovl, /<G=HWFrameTime/);
});
for (const [id, count] of [['W',84],['L',122],['JJ',46]]) check(id+' uses only same-instance HWiNFO inputs for the displayed FPS fields', () => {
  const text=fs.readFileSync(path.join(path.dirname(ovlPath),'YeManOBS-'+id+'-1.ovl'),'latin1');
  const sources=[...text.matchAll(/^\[Source(\d+)\]\r?\n([^\[]*?)(?=^\[)/gm)].map(([,index,body])=>({
    index:Number(index),...Object.fromEntries([...body.matchAll(/^(\w+)=(.*)$/gm)].map(([,k,v])=>[k,v]))
  }));
  assert.equal(Number(text.match(/^Sources=(\d+)/m)[1]), count);
  assert.equal(sources.length,count);
  const source=name=>{
    const matches=sources.filter(s=>s.Name===name);
    assert.equal(matches.length,1,name);
    const s=matches[0];
    assert.equal(s.Provider,'HwInfo');assert.equal(s.SensorInst,'0');assert.equal(s.Units,'FPS');
    return s;
  };
  function pair(label,stat,a,b) {
    const left=source(a),right=source(b),result=source(label);
    for(const [s,kind] of [[left,'Presented'],[right,'Displayed']]){
      assert.equal(s.ReadingName,'Framerate '+kind+' ('+stat+')');
      assert.equal(s.ReadingType,'8');assert.equal(s.Formula,'');
      // OverlayEditor invalidates missing inputs in registration order.
      // A formula-only row must run after both inputs, never on the first reading.
      assert(s.index<result.index);
    }
    assert.equal(result.ReadingType,'0');
    assert.equal(result.Formula,'if(validate('+a+'),if(validate('+b+'),max('+a+','+b+'),'+a+'),'+b+')');
    assert(text.includes('%'+label+'%'));
  }
  pair('FPS','avg','HWP','HWD');
  if(id==='W')pair('FPS Low','1%','HWLP','HWLD');
});
function harness(options = {}) {
  const calls = [], loadedLayouts = [], shown = []; let active = new Set(options.active ?? ['rtss']); let backend = true; let layout = options.layout ?? 'YeManOBS-W-1.ovl';
  const deps = {
    ownsYmcc(){return options.ymccOwned===true||options.ownsYmcc===true;},
    async capabilities() { calls.push('capabilities'); if(options.failCapabilities)throw Error('capability query unavailable');return { steam: options.steam !== false, steamAbsent: options.steamAbsent === true, ymcc: options.ymcc !== false, ymccOwned: options.ymccOwned === true, ymccGlobal: options.ymccGlobal === true }; },
    async ensureRtss() { calls.push('ensure-rtss'); if(options.failEnsure)throw Error('backend unavailable'); backend = true; },
    async setSteam(pos) { calls.push('steam:' + pos); if (options.fail === 'steam:' + pos) return { confirmed: false, reason: 'queued' }; pos ? active.add('steam') : active.delete('steam'); if(pos)assert(active.size<=1); return { confirmed: true }; },
    async setRtss(show, prefs) { calls.push('rtss:' + show); if (options.fail === 'rtss:' + show) return { confirmed: false }; layout = show ? ({W:'YeManOBS-W-1.ovl',L:'YeManOBS-L-1.ovl',J:'YeManOBS-JJ-1.ovl'})[prefs.rtssTemplate] : 'Empty.ovl'; loadedLayouts.push(layout); show ? active.add('rtss') : active.delete('rtss'); if(show)assert(active.size<=1); return { confirmed: true }; },
    async setYmcc(show, prefs) { calls.push('ymcc:' + show); if (!show && options.closeGate && !(await options.closeGate).confirmed) return {confirmed:false}; if (options.fail === 'ymcc:' + show) return { confirmed: false }; if (show) shown.push(structuredClone(prefs)); show ? active.add('ymcc') : active.delete('ymcc'); return { confirmed: true }; },
  };
  return { router: m.createMonitorOutputCoordinator(deps), shown, calls, active: () => [...active], backend: () => backend, layout: () => layout, loadedLayouts };
}
for (const [output, calls] of [
  ['steam', ['capabilities','steam:0','rtss:false','ymcc:false','steam:1']],
  ['ymcc', ['capabilities','ymcc:false','ymcc:true','rtss:false']],
  ['rtss', ['capabilities','ymcc:false','ymcc:true','rtss:false']],
]) {
  const h = harness();
  if(output!=='steam')h.router.rememberRtssOutput();
  const result = await h.router.apply({ ...defaults, output });
  check('Confirmed output and retained RTSS backend: ' + output, () => { const target=output==='rtss'?'ymcc':output;
    assert(result.ok); assert.equal(result.applied, target); assert.deepEqual(h.active(), [target]);
    if(target==='ymcc')assert.equal(h.shown[0].ymcc.layout,output==='rtss'?'rtssClassic':defaults.ymcc.layout); assert(h.backend()); assert.deepEqual(h.calls,calls); });
}
{
  const h = harness({active:['rtss','ymcc']}); const result = await h.router.apply({ ...defaults, output:'ymcc', enabled: false });
  check('Custom OFF reclaims its window without touching an unowned RTSS OSD or limit', () => { assert(result.ok); assert.equal(result.applied, 'off'); assert.deepEqual(h.active(), ['rtss']); assert(h.backend()); assert.deepEqual(h.calls,['ymcc:false']); });
}
for (const [fail, output, ymccCarrier] of [['steam:0','ymcc','steam-preferred'],['rtss:false','steam','desktop'],['ymcc:false','ymcc','desktop']]) {
  const h = harness({ fail }); const result = await h.router.apply({...defaults,output,ymccCarrier});
  check('Unconfirmed required hide prevents target enable: ' + fail, () => { assert(!result.ok); assert.equal(result.applied, 'unknown'); assert(!h.calls.includes('ymcc:true')); assert(!h.calls.includes('steam:1')); });
}
{
  const h = harness({ ymcc: false }); const result = await h.router.apply(defaults);
  check('Unintegrated product HUD rejects BEFORE any write or backend start', () => { assert(!result.ok); assert.equal(result.phase, 'preflight'); assert.deepEqual(h.calls, ['capabilities']); assert.deepEqual(h.active(), ['rtss']); });
}
{
  const h = harness({ steam: false,active:[] }); const result = await h.router.apply({ ...defaults, output: 'rtss' });
  check('Unknown Steam state is outside the RTSS switch', () => { assert(result.ok); assert.deepEqual(h.calls, ['capabilities','ymcc:false','ymcc:true']);assert.equal(h.shown[0].ymcc.layout,'rtssClassic'); });
}
{
  const h = harness({active:[]}); const first = structuredClone(defaults); const a = h.router.apply(first); first.output = 'steam'; const b = h.router.apply({ ...defaults, output: 'rtss' });
  await a; await b;
  check('Serial requests snapshot intent and converge to last output without overlap', () => { assert.deepEqual(h.active(), ['ymcc']); assert.deepEqual(h.shown.map(p=>p.ymcc.layout),[defaults.ymcc.layout,'rtssClassic']); });
}
for (const template of ['W', 'L', 'J']) {
  const h = harness({active:['ymcc'],layout:'Empty.ovl'});
  const result = await h.router.apply({...defaults,output:'rtss',rtssTemplate:template});
  check('Legacy template moves to the classic HUD without changing the standalone OSD: '+template,()=>{
    assert(result.ok);assert.deepEqual(h.loadedLayouts,[]);
    assert.deepEqual(h.calls,['capabilities','ymcc:false','ymcc:true']);
    assert.deepEqual(h.active(),['ymcc']);
    assert.equal(h.shown[0].rtssTemplate,template);
    assert.equal(h.shown[0].ymcc.layout,'rtssClassic');
  });
}
{
  const h = harness({fail:'ymcc:false'}),result=await h.router.apply({...defaults,output:'rtss'});
  check('failed custom-output close cannot replace an existing horizontal RTSS layout with Empty',()=>{
    assert(!result.ok);assert.equal(result.phase,'hide-ymcc');assert.equal(h.layout(),'YeManOBS-W-1.ovl');assert.deepEqual(h.loadedLayouts,[]);assert(!h.calls.includes('rtss:true'));
  });
}
{
  let finish;const closeGate=new Promise(resolve=>{finish=resolve}),h=harness({closeGate});
  const pending=h.router.apply({...defaults,output:'rtss'});for(let i=0;i<25;i++)await Promise.resolve();
  const waitingLayout=h.layout(),waitingLoads=[...h.loadedLayouts];finish({confirmed:false});const result=await pending;
  check('waiting or timed-out close leaves the previous RTSS layout intact',()=>{
    assert.equal(waitingLayout,'YeManOBS-W-1.ovl');assert.deepEqual(waitingLoads,[]);assert(!result.ok);assert(!h.calls.includes('rtss:true'));
  });
}
{
  const h=harness({fail:'ymcc:true'}),result=await h.router.apply({...defaults,output:'rtss',rtssTemplate:'L'});
  check('Classic HUD load failure is unconfirmed and never pre-clears to Empty',()=>{
    assert(!result.ok);assert.equal(result.phase,'show-ymcc');assert.equal(result.applied,'unknown');assert.equal(h.layout(),'YeManOBS-W-1.ovl');assert.deepEqual(h.loadedLayouts,[]);
  });
}
{
  const h=harness({fail:'ymcc:false'});await h.router.apply({...defaults,output:'rtss'});
  const recovered=harness();const result=await recovered.router.apply({...defaults,output:'rtss'});
  check('default RTSS selection preserves standalone layout and shows one classic HUD',()=>{
    assert.equal(m.normalizeMonitorOutput({output:'rtss'}).rtssTemplate,'W');assert(result.ok);assert.equal(recovered.layout(),'YeManOBS-W-1.ovl');assert.deepEqual(recovered.loadedLayouts,[]);assert.deepEqual(recovered.shown.map(p=>p.ymcc.layout),['rtssClassic']);
  });
}

// OFF must release owned windows even after a failed switch. These checks use
// the same production coordinator and original memory-only output ports.
const offBoundaries=[];
for(const scenario of [
 {name:'backend-start-fails',active:['ymcc'],failEnsure:true},
 {name:'steam-read-unconfirmed',active:['ymcc'],steam:false},
 {name:'rtss-hide-unconfirmed',active:['ymcc'],fail:'rtss:false'},
 {name:'steam-hide-unconfirmed',active:['ymcc'],fail:'steam:0',output:'steam'},
 {name:'unavailable-but-owned-carrier',active:['ymcc'],ymcc:false,ymccOwned:true,failEnsure:true},
 {name:'native-hide-unconfirmed-still-closes-others',active:['ymcc','rtss','steam'],fail:'ymcc:false'},
]){
 const h=harness(scenario);
 // Steam is still a distinct carrier. A legacy RTSS request is now owned by the desktop HUD.
 const external=scenario.output==='steam';
 const result=await h.router.apply({...defaults,enabled:false,output:scenario.output??'rtss'});
 const knownNativeClosed=scenario.fail==='ymcc:false'?h.active().includes('ymcc'):!h.active().includes('ymcc');
 const otherClosesContinue=external?h.calls.includes('rtss:false')&&h.calls.includes('steam:0'):h.calls.length===1&&h.calls[0]==='ymcc:false';
 const failure=external?scenario.fail:scenario.fail==='ymcc:false';
 offBoundaries.push({name:scenario.name,ok:knownNativeClosed&&otherClosesContinue&&!h.calls.includes('ensure-rtss')&&!h.calls.some(c=>c==='rtss:true'||c==='ymcc:true'||c==='steam:1')&&(failure?!result.ok&&result.applied==='unknown':result.ok&&result.applied==='off'),calls:h.calls,active:h.active(),result});
}
{
 const h=harness({active:['ymcc'],fail:'ymcc:true'});const first=await h.router.apply({...defaults,output:'rtss'});const closed=await h.router.apply({...defaults,enabled:false,output:'rtss'});
 offBoundaries.push({name:'failed-switch-followed-by-OFF-releases-owned-carrier',ok:!first.ok&&closed.ok&&closed.applied==='off'&&!h.active().includes('ymcc')&&!h.calls.includes('ensure-rtss')&&h.calls.filter(c=>c==='ymcc:false').length===2,calls:h.calls,active:h.active(),first,closed});
}

for(const scenario of [
 {name:'owned-close-before-rejected-capabilities',active:['ymcc'],ownsYmcc:true,failCapabilities:true},
 {name:'failed-owned-close-not-retried-after-rejected-capabilities',active:['ymcc'],ownsYmcc:true,failCapabilities:true,fail:'ymcc:false'},
 {name:'no-registered-owner-no-early-close',active:['rtss'],ownsYmcc:false,ymcc:false,failCapabilities:true},
 {name:'global-OFF-requires-only-owned-close-ack',active:['ymcc'],ownsYmcc:true,ymccGlobal:true},
]){
 const h=harness(scenario);const result=await h.router.apply({...defaults,enabled:false,output:scenario.ymccGlobal?'ymcc':'steam'});
 const closeCalls=h.calls.filter(c=>c==='ymcc:false').length;
 const ok=scenario.failCapabilities?
  !result.ok&&result.applied==='unknown'&&!h.calls.includes('ensure-rtss')&&closeCalls===(scenario.ownsYmcc?1:0)&&h.calls.includes('rtss:false')&&(scenario.ownsYmcc?h.calls[0]==='ymcc:false'&&(scenario.fail?h.active().includes('ymcc'):!h.active().includes('ymcc')):!h.calls.includes('steam:0')):
  result.ok&&result.applied==='off'&&closeCalls===1&&h.calls.length===1&&!h.active().includes('ymcc');
 offBoundaries.push({name:scenario.name,ok,calls:h.calls,active:h.active(),result});
}
write('OFF-FAILURE-BOUNDARIES.json',JSON.stringify({ok:offBoundaries.every(c=>c.ok),cases:offBoundaries,scope:'Original production coordinator; synthetic dependency failures; no installed/native control'},null,2));
for(const c of offBoundaries)check('OFF failure boundary: '+c.name,()=>assert(c.ok,JSON.stringify(c)));
for (const layout of layouts) {
  const prefs = structuredClone(defaults); prefs.ymcc.layout = layout;
  write('ymcc-' + layout + '.json', JSON.stringify(m.monitorTemplateDocument(prefs), null, 2));
}
const report = { suite: 'YMCC output templates and exclusive routing', passed: cases.length, cases,
  scope: 'Production pure TS model/coordinator with memory-only deps; no Steam/game/native/process IO. No fresh live carrier validation.' };
write('TEMPLATE-MODEL-SELFTEST.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
});
