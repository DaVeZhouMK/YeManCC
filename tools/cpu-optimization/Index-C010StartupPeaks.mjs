import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// C010 scene labels are bound to this corpus, not inferred from its image hash.
const [evidenceRoot, ...extra] = process.argv.slice(2);
if (!evidenceRoot || extra.length) {
  console.error('Usage: node Index-C010StartupPeaks.mjs <C010 evidence directory>');
  process.exit(2);
}
const root = fs.realpathSync(evidenceRoot);
const read = (dir, file) => JSON.parse(fs.readFileSync(path.join(root, dir, file), 'utf8'));
const exists = (dir, file) => fs.existsSync(path.join(root, dir, file));
const hash = (dir, file) => createHash('sha256').update(fs.readFileSync(path.join(root, dir, file))).digest('hex').toUpperCase();
const ids = fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort();
const image = 'C010CA7131D342473C51EC87C73EB0AEF5C74ACB0DAF11E6F9458478BB80EBE1';
const startupAA = ['77cb86019b1b', 'f302a618bc06', '3e17a35f9c2e', '7f05bd9eac31'];
const scenes = {
  ...Object.fromEntries(startupAA.map(id => [id, ['original-startup', 'C010-STARTUP-AA.zh-CN.md']])),
  '90d063e2596b': ['state-probe-original', 'LOSSLESS-STATE-LIVE.zh-CN.md'],
  '2664802b0390': ['state-probe-candidate', 'LOSSLESS-STATE-LIVE.zh-CN.md'],
  'cdc669d1fc41': ['rollback-verification', 'LOSSLESS-STATE-LIVE.zh-CN.md'],
  '1e0b7274997c': ['original-game-running', 'LOSSLESS-PATH-LIVE-PILOT.zh-CN.md'],
  'be2b1cafa0d0': ['original-game-running', 'STARTUP-C010-LOSSLESS-PATH-PEAK.zh-CN.md'],
  'b4e00f5b0a6b': ['original-startup', 'STARTUP-WEBVIEW-ROLE-SPLIT.zh-CN.md'],
  '405b5e3c6b4e': ['rollback-verification', 'STARTUP-BROWSER-TRACE-ATTEMPT.zh-CN.md'],
  '3ef003f00f51': ['original-startup', 'LOSSLESS-INSTALLED-PAIR-AND-SCHEDULE-PILOT.zh-CN.md'],
  '6b9baee4d13a': ['original-startup', 'LOSSLESS-ENV-LIVE.zh-CN.md'],
  '938356fa23bc': ['original-startup', 'STARTUP-C010-TWO-BROWSER-GENERATIONS.zh-CN.md'],
  '773114944129': ['original-startup', 'STARTUP-C010-JOINT-PEAK.zh-CN.md'],
  '0ec1e8893459': ['original-startup', 'STARTUP-C010-FAULT-IMAGE-BINDINGS.zh-CN.md'],
  'dfed97722119': ['original-startup', 'STARTUP-25S-STEAM-REBUILD.zh-CN.md'],
  'b048034798f7': ['original-recovery', 'STARTUP-C010-TWO-BROWSER-GENERATIONS.zh-CN.md'],
  '7f5aeb7c5c8b': ['query-probe-original', 'LOSSLESS-ENV-LIVE.zh-CN.md'],
  '70995507a26c': ['query-probe-candidate', 'LOSSLESS-ENV-LIVE.zh-CN.md'],
  'edc4e3a72817': ['query-probe-original', 'LOSSLESS-PATH-LIVE-PILOT.zh-CN.md'],
  '5b4e9f4da5cd': ['query-probe-candidate', 'LOSSLESS-PATH-LIVE-PILOT.zh-CN.md'],
  '365a183b532b': ['appearance-instrumented', 'STEAM-APPEARANCE-PRECONTROL.zh-CN.md'],
  '6ca2b89bf427': ['appearance-instrumented', 'STEAM-APPEARANCE-LIVE-PHASES.zh-CN.md'],
  '97696ca59fac': ['appearance-instrumented', 'AppearanceStartupPhases-a4017ba3c574433a81f59c782b7d5190/CAPTURE.json'],
  'ca1dcb41e84a': ['appearance-instrumented', 'AppearanceStartupPhases-937d8bde774942aaa7121a5c1ade1f51/CAPTURE.json'],
};
const captures = new Map();
for (const dir of ids.filter(id => /^StartupTrace-[\da-f]{12}$/.test(id) && exists(id, 'RESULT.json'))) {
  const result = read(dir, 'RESULT.json');
  if (result.image?.Hash !== image || result.status !== 'RECORDED_PENDING_REPLAY') continue;
  if (result.browserStartup === true) continue;
  const a = read(dir, 'ANCHORS.json');
  assert.equal(a.etlSha, result.etl.Hash);
  assert.equal(a.windowKind, 'startup');
  assert.equal(a.startupWidePeak, true);
  assert.equal(result.wprStart.exit, 0);
  assert.equal(result.wprStop.exit, 0);
  assert.ok(!captures.has(a.etlSha));
  const [scene, reference] = scenes[dir.slice(-12)] ?? ['unconfirmed', null];
  captures.set(a.etlSha, { dir, a, scene, reference, scheduleOnly: result.scheduleOnly === true, profileSha: result.profile.Hash, replays: [] });
}
for (const dir of ids.filter(id => /^Run-[\da-f]{32}$/.test(id) && exists(id, 'BINDING.json') && exists(id, 'REPLAY.json'))) {
  const r = read(dir, 'REPLAY.json');
  const c = captures.get(r.etlSha);
  const s = r.scopes?.find(s => s.label === 'dynamic-tree');
  if (!c || r.EventsLost !== 0 || !s || s.windows.map(w => w.widthMs).join() !== '10,25,100') continue;
  if (r.lo !== c.a.lo || r.hi !== c.a.hi || r.freq !== c.a.frequency) continue;
  const host = r.processes[0];
  if (host.Pid !== c.a.pid || host.Name !== c.a.image || host.start < c.a.rootStartMin || host.start > c.a.rootStartMax) continue;
  const binding = read(dir, 'BINDING.json');
  assert.equal(binding.result.Hash, hash(dir, 'REPLAY.json'));
  assert.ok(binding.inputs.some(x => x.Hash === c.a.etlSha));
  assert.ok(binding.inputs.some(x => x.Hash === r.inputSha));
  const peaks = s.windows.map(w => {
    assert.equal(w.parts.reduce((n,p) => n+p.ticks, 0), w.cpuTicks);
    assert.ok(w.start >= r.lo && w.end <= r.hi);
    assert.equal(w.end-w.start, r.freq*w.widthMs/1000);
    const top = w.parts.reduce((x,y) => x.ticks >= y.ticks ? x : y);
    return { widthMs: w.widthMs, startQpc: w.start, cpuMs: w.cpuMs, topImage: top.Name, topPid: top.Pid };
  });
  const metrics = { totalCpuTicks: s.totalCpuTicks, peaks };
  if (c.metrics) assert.deepEqual(c.metrics, metrics, `${c.dir} inconsistent same-window replay`);
  c.metrics = metrics;
  c.replays.push({ dir, sha: binding.result.Hash });
}
const rows = [...captures].map(([etlSha, {a, ...r}]) => ({ ...r, etlSha, windowSeconds: (a.hi-a.lo)/a.frequency,
  hostPid: a.pid, cpuMs: r.metrics ? r.metrics.totalCpuTicks*1000/a.frequency : null }));
const leaders = filter => [10,25,100].map(widthMs => rows.filter(r => filter(r) && r.metrics)
  .map(r => ({ trace: r.dir, scene: r.scene, scheduleOnly: r.scheduleOnly, windowSeconds: r.windowSeconds, ...r.metrics.peaks.find(w => w.widthMs === widthMs) }))
  .sort((a,b) => b.cpuMs-a.cpuMs || a.trace.localeCompare(b.trace))[0]);
const aaRuns = startupAA.map(id => {
  const run = rows.find(r => r.dir === `StartupTrace-${id}`);
  assert.ok(run?.metrics && run.scheduleOnly && run.windowSeconds === 5, `missing qualified A/A: ${id}`);
  return run;
});
assert.equal(new Set(aaRuns.map(r => r.profileSha)).size, 1);
const range = values => ({ min: Math.min(...values), max: Math.max(...values), spread: Number((Math.max(...values) - Math.min(...values)).toFixed(4)) });
function aaRendererPhases() {
  const indexName = 'C010-DESKTOP-AA-RENDERER-BIRTH-PEAKS.json';
  if (!exists('.', indexName)) return undefined;
  const index = read('.', indexName);
  assert.equal(index.eventsLost, 0);
  assert.equal(index.arms.length, aaRuns.length);
  const widths = [10, 25, 100];
  const phases = ['before', 'crossing', 'after'];
  const arms = aaRuns.map((run, i) => {
    const arm = index.arms[i];
    assert.equal(arm.arm, i + 1);
    assert.equal(arm.etlSha, run.etlSha);
    assert.equal(arm.anchorSha, hash(run.dir, 'ANCHORS.json'));
    assert.match(arm.replay, /^StartupRoles-[a-f0-9]{32}$/);
    assert.equal(arm.replaySha, hash(arm.replay, 'REPLAY.json'));
    const replay = read(arm.replay, 'REPLAY.json');
    const schedule = replay.scopes.find(x => x.label === 'dynamic-tree');
    const {lo, hi, freq, firstRendererBirthSplit: birth, rendererBirthCrossing: crossing} = replay;
    const anchor = captures.get(run.etlSha).a;
    assert.equal(replay.etlSha, run.etlSha);
    assert.equal(replay.inputSha, arm.anchorSha);
    assert.equal(replay.EventsLost, 0);
    assert.deepEqual([lo, hi, freq], [anchor.lo, anchor.hi, anchor.frequency]);
    assert.deepEqual([birth.Pid, birth.birthQpc, birth.key], [arm.birth.Pid, arm.birth.birthQpc, arm.birth.key]);
    assert.equal(crossing.birthQpc, birth.birthQpc);
    assert.equal(schedule.totalCpuTicks, run.metrics.totalCpuTicks);
    const byPhase = { before: birth.before.windows, crossing: crossing.windows, after: birth.after.windows };
    return phases.map(phase => {
      const windows = byPhase[phase];
      assert.deepEqual(windows.map(w => w.widthMs), widths);
      return windows.map((w, j) => {
        const {start, end, cpuTicks} = w;
        assert.ok([start, end, cpuTicks].every(Number.isSafeInteger) && cpuTicks >= 0);
        assert.ok(lo <= start && end <= hi && end - start === freq * widths[j] / 1000);
        assert.ok(phase === 'before' ? end <= birth.birthQpc : phase === 'after' ? start >= birth.birthQpc : start < birth.birthQpc && birth.birthQpc < end);
        const cpuMs = cpuTicks * 1000 / freq;
        assert.equal(cpuMs, arm.windows[j][`${phase}CpuMs`]);
        return cpuMs;
      });
    });
  });
  return Object.fromEntries(phases.map((phase, i) => [phase,
    widths.map((widthMs, j) => ({ widthMs, ...range(arms.map(a => a[i][j])) }))]));
}

console.log(JSON.stringify({ image, rows, highlights: { allRecorded: leaders(() => true),
  originalFiveSeconds: leaders(r => ['original-startup','original-game-running'].includes(r.scene) && r.windowSeconds === 5),
  originalFiveSecondsSchedule: leaders(r => ['original-startup','original-game-running'].includes(r.scene) && r.windowSeconds === 5 && r.scheduleOnly),
  startupAA: { traces: aaRuns.map(r => r.dir), profileSha: aaRuns[0].profileSha,
    peakCpuMs: [10,25,100].map(widthMs => ({ widthMs, ...range(aaRuns.map(r => r.metrics.peaks.find(w => w.widthMs === widthMs).cpuMs)) })),
    rendererPhaseCpuMs: aaRendererPhases(),
    totalCpuMs: range(aaRuns.map(r => r.cpuMs)) } } }, null, 2));
