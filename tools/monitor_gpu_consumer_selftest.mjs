// GPU native packet -> existing YMCC hub -> both existing HUD contracts.
// Fixtures/virtual deadlines only; no acquisitions or CPU measurements.
import assert from 'node:assert/strict';
import {assertHudPresets} from './fixtures/monitor_hud_presets.mjs';
import {assertHudRows, loadHudModel, openHudReplay} from './fixtures/monitor_hud_replay.mjs';

const replay = openHudReplay('YMCC_MONITOR_GPU_OUT', 'NATIVE-GPU-RESULT.json', 'GPU-CONSUMER-RESULT.json');
const native = replay.data;
assert.equal(native.ok, true, 'Native GPU replay failed');
assert(Array.isArray(native.cases) && native.cases.length >= 19 &&
  native.cases.every(name=>typeof name==='string' && name.trim()) &&
  new Set(native.cases).size===native.cases.length, 'Missing or duplicate native GPU cases');
assertHudRows(native.frames, [
  '5080-beats-AMD-coherent', 'idle-5080-does-not-demote',
  'higher-power-eGPU-promotes', 'unplugged-eGPU-unknown-not-AMD',
]);
const m = await loadHudModel(), now = 1700000000000, cases = [];
const by=name=>native.frames.find(f=>f.name===name).top;
const legacyFps = {ts:now, fps:117, fps1:89, gpu:99, packagePower:20, game:'fixture', pid:42};
const fpsAt = (at, lifetime = 5000) => JSON.stringify({
  ...legacyFps, ts:at, processCreated:'123456789', fpsSource:'hwinfo-presented',
  fpsObservedAt:at, fpsValidUntil:at + lifetime, fpsPollPeriodMs:1000,
});
const view = (top, extra = {}, at = now) => {
  const hub = m.createMonitorDataHub({
    now: () => at, invoke: async () => {throw Error('unexpected IO')},
    readTextFile: async () => {throw Error('no reader')}, setTimer: () => 1, clearTimer() {},
  });
  return hub.admitDisplayPublication({
    schema:1, session:1, generation:1, seq:1, collectedAt:at, topActive:true,
    fpsActive:true, hwDown:false, available:true, top:JSON.stringify(top), fps:fpsAt(at), ...extra,
  });
};
const test=(name,fn)=>{fn();cases.push(name);};const p=m.normalizeMonitorOutput({ymcc:{fields:m.hudDataPresetFields('detailed')}});
test('legacy highest-core switches are retired and current HUD presets remain selectable', () => {
  const fields = m.normalizeMonitorOutput({ymcc:{fields:{cpuPeak:true,cpuPeakBar:true}}}).ymcc.fields;
  for (const id of ['cpuPeak', 'cpuPeakBar']) {
    assert(!m.HUD_METRICS.some(metric => metric.id === id));
    assert(!Object.hasOwn(fields, id));
  }
  assert(m.HUD_METRICS.some(metric => metric.id === 'cpuUsageBar'));
  assertHudPresets(m);
});
for(const f of native.frames)test(f.name+' survives sole-facade and both output contracts',()=>{const v=view(f.top);assert(v);const d=m.hudFromUniformSnapshot(v,now);const desktop=m.admitDesktopHudFrame({type:'desktop-hud',protocol:1,hudId:1,nonce:'gpu-fixture-token',seq:1,expiresAt:now+6000,show:true,preferences:p,data:d},1,'gpu-fixture-token',now,0),steam=m.admitHudFrame({type:'hud',protocol:1,runId:'a'.repeat(32),session:'gpu-fixture-token',seq:1,operation:1,expiresAt:now+6000,show:false,game:null,preferences:p,data:d},'a'.repeat(32),now,0);assert(desktop&&steam);for(const data of [d,desktop.data,steam.data]){assert.equal(data.values.gpuPower,f.top.gpuPowerW);assert.equal(data.values.gpuTemp,f.top.gpuTempC);assert.equal(data.values.gpuUsage,f.top.gpuUsagePct);assert.equal(data.values.gpuVoltage,f.top.gpuVoltageV);assert.equal(data.values.vramUsed,f.top.gpuMemoryUsedMb===null?null:f.top.gpuMemoryUsedMb/1024);assert.equal(data.freshUntil.gpu,f.top.ts+(f.top.hwLifetimeMs??6000));}assert.equal(v.top.gpuName,f.top.gpuName);assert.equal(v.top.gpuSelectionPresent,f.top.gpuSelectionPresent);});
test('unplugged selected GPU cannot borrow latched FPS gpu=99 or coerce null power/clock into 0',()=>{const d=m.hudFromUniformSnapshot(view(by('unplugged-eGPU-unknown-not-AMD')),now);for(const id of ['gpuPower','gpuClock','gpuTemp','gpuUsage','gpuVoltage','vramUsed','vramTotal'])assert.equal(m.hudValue(d,id),'—');assert.equal(m.hudPercentValue(d,'gpuUsage'),null);assert.equal(m.hudMetricAvailable(d,'gpuBar'),false);assert.equal(d.values.fps,117);});
test('explicit absent-card proof suppresses stray lower-card readings, not fake zero',()=>{const v=view({...by('5080-beats-AMD-coherent'),gpuSelectionPresent:false});for(const key of ['gpuPowerW','gpuClockMhz','gpuTempC','gpuVoltageV','gpuMemoryUsedMb','gpuUsagePct'])assert.equal(v.top[key],null);const d=m.hudFromUniformSnapshot(v,now);for(const id of ['gpuPower','gpuClock','gpuTemp','gpuVoltage','vramUsed','gpuUsage'])assert.equal(m.hudValue(d,id),'—');});
test('selected GPU utilization stays available without a game/FPS publication',()=>{const d=m.hudFromUniformSnapshot(view(by('5080-beats-AMD-coherent'),{fps:null,fpsActive:false}),now);assert.equal(d.values.gpuUsage,50);assert.equal(m.hudPercentValue(d,'gpuUsage'),50);assert.equal(d.values.fps,undefined);});
test('independent selected-GPU lease expires at hardware deadline despite fresh FPS', () => {
  const top = by('5080-beats-AMD-coherent');
  const later = now + 3000;
  const data = m.hudFromUniformSnapshot(view(top, {}, later), later);
  assert.equal(data.freshUntil.fps, later + 5000);
  const deadline=top.ts+(top.hwLifetimeMs??6000);
  assert.equal(data.freshUntil.gpu,deadline);
  assert.equal(m.ageHudData(data,deadline-1).values.gpuUsage, 50);
  const expired = m.ageHudData(data,deadline);
  assert.equal(expired.values.gpuUsage, null);
  assert.equal(expired.values.fps, 117);
  assert.equal(m.hudPercentValue(expired, 'gpuUsage'), null);
});
test('fresh selected GPU does not inherit FPS expiry or a legacy latched GPU reading', () => {
  const top = {...by('5080-beats-AMD-coherent'),hwLifetimeMs:6000};
  const data = m.hudFromUniformSnapshot(view(top), now);
  assert.equal(data.values.fps, 117);
  const invalid = m.hudFromUniformSnapshot(view(top, {fps:fpsAt(now, 4000)}), now);
  assert.equal(invalid.values.fps, undefined);
  assert.equal(invalid.values.gpuUsage, 50);
  assert.equal(m.ageHudData(data, now + 4999).values.fps, 117);
  const aged = m.ageHudData(data, now + 5000);
  assert.equal(aged.values.fps, null);
  assert.equal(aged.values.gpuUsage, 50);

  const old = {...top};
  for (const key of ['gpuUsagePct', 'gpuName', 'gpuSelectionPinned', 'gpuSelectionPresent']) delete old[key];
  const legacy = view(old, {fps:JSON.stringify(legacyFps)});
  assert.equal(legacy.fps.gpu, 99);
  const unproven = m.hudFromUniformSnapshot(legacy, now);
  assert.equal(unproven.values.fps, undefined);
  assert.equal(unproven.values.gpuUsage, undefined);
  assert(!Object.hasOwn(unproven.freshUntil, 'gpu'));
  const tagged = m.hudFromUniformSnapshot(view(old), now);
  assert.equal(tagged.values.fps, 117);
  assert.equal(tagged.values.gpuUsage, null);
  assert(!Object.hasOwn(tagged.freshUntil, 'gpu'));
  const legacyData = {...tagged, values:{...tagged.values, gpuUsage:99}};
  assert.equal(m.ageHudData(legacyData, now + 4999).values.gpuUsage, 99);
  assert.equal(m.ageHudData(legacyData, now + 5000).values.gpuUsage, null);
});
test('already expired selected GPU stays unknown even if FPS packet is newer',()=>{const d=m.hudFromUniformSnapshot(view({...by('5080-beats-AMD-coherent'),ts:now-6000}),now);assert.equal(d.values.gpuUsage,null);assert.equal(d.values.fps,117);assert.equal(m.hudPercentValue(m.ageHudData(d,now),'gpuUsage'),null);});
test('selected numeric admission rejects strings, NaN, negatives and percent overflow without false zero',()=>{for(const bad of ['50',NaN,Infinity,-1,null,undefined]){const t={...by('5080-beats-AMD-coherent'),gpuPowerW:bad,gpuClockMhz:bad,gpuUsagePct:bad};const v=view(t);assert.equal(v.top.gpuPowerW,null);assert.equal(v.top.gpuClockMhz,null);assert.equal(m.hudFromUniformSnapshot(v,now).values.gpuUsage,null);}assert.equal(view({...by('5080-beats-AMD-coherent'),gpuUsagePct:101}).top.gpuUsagePct,null);});
test('identity/presence/load changes participate in existing display-feed key without new request',()=>{const a=view(by('5080-beats-AMD-coherent'));for(const patch of [{gpuName:'another GPU'},{gpuSelectionPresent:false},{gpuUsagePct:25},{gpuTempC:95},{gpuPowerW:30},{gpuClockMhz:600}])assert.notEqual(m.monitorSnapshotDisplayKey(a),m.monitorSnapshotDisplayKey(view({...by('5080-beats-AMD-coherent'),...patch})));});
// The selected dGPU can legitimately be idle while the iGPU is busy.
function checkSelectedPower({cards,top}) {
  assert.match(top.gpuName,/RTX 5080/);
  const selected=cards.filter(card=>card.name===top.gpuName);
  assert.equal(selected.length,1,'Ambiguous or missing selected GPU');
  const power=selected[0].powerW;
  assert(Number.isFinite(power));
  assert.equal(top.gpuPowerW,power>=0 && power<=1e9 ? power : null,'Cross-device GPU power');
}
test('idle discrete selection cannot borrow integrated power',()=>{
  const top=by('idle-5080-does-not-demote');
  const cards=[{name:'iGPU [#1]: AMD Radeon',powerW:80},{name:top.gpuName,powerW:5}];
  checkSelectedPower({cards,top});
  assert.throws(()=>checkSelectedPower({cards,top:{...top,gpuPowerW:80}}),/Cross-device/);
  assert.throws(()=>checkSelectedPower({cards:[...cards,cards[1]],top}),/Ambiguous/);
});
const {live} = native;
const liveChecked = live.attempted === true && live.available === true && live.fresh === true;
if (liveChecked) test('fresh one-shot diagnostic recognizes both reported cards', () => {
  assert(live.cards.some(c => /AMD Radeon/.test(c.name)));
  assert(live.cards.some(c => /RTX 5080/.test(c.name)));
  checkSelectedPower(live);
});
const result = {
  ok: true, cases, nativeCases: native.cases.length, liveChecked,
  scope: 'Hub, model, freshness and both HUD packets using synthetic sequences. No installed app/game/eGPU acceptance.',
};
replay.write(result);
console.log(JSON.stringify({...result, cases: cases.length}));
