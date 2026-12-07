import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const widths = [10, 25, 100];
const phases = ['before','crossing','after'];
const installed0045Image = '9c919befbea3650e298535f5615b651e2ede15df836847ede5e2c542cb23945e';
const installed0045Profile = '45370614d9ae8dc8a2fd3c4cb71d7ea1a78fe7329143e261f3494be1e9f180a7';
const rdr2Image = 'd:\\game\\red dead redemption 2\\rdr2.exe';
const foregroundGameImages = new Set(['d:\\game\\xkfyz\\wuxia.exe', 'd:\\game\\ck3\\binaries\\ck3.exe']);
const installedGameImages = new Set([rdr2Image, ...foregroundGameImages]);
const digest = v => typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v);
const count = v => Number.isSafeInteger(v) && v >= 0;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const parse = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
};

function readPhasePeaks(r, peaks, globalRows, readPeak) {
  const split = r.rendererBirthPeaks;
  const cut = split?.birthQpc;
  const browser = split?.browser;
  assert.ok(count(cut) && r.lo < cut && cut < r.hi && count(browser?.birthQpc) &&
    r.lo <= browser.birthQpc && browser.birthQpc < cut, 'Missing renderer birth boundary');
  const matches = (p, generation) => p.Pid === generation.pid && p.start === generation.birthQpc &&
    typeof generation.processKey === 'string' && /^[1-9a-f][0-9a-f]*$/i.test(generation.processKey) && p.key === generation.processKey;
  const renderers = (r.processes ?? []).filter(p => matches(p, split) && p.Parent === browser.pid && p.Name?.toLowerCase() === 'msedgewebview2.exe');
  const browsers = (r.processes ?? []).filter(p => matches(p, browser) && p.end > cut && p.Name?.toLowerCase() === 'msedgewebview2.exe');
  assert.ok(renderers.length === 1 && browsers.length === 1, 'Renderer and browser process generations do not bind');
  const identity = (pid, birth, key) => JSON.stringify([pid,birth,key]);
  const processes = new Map(r.processes.map(p => [identity(p.Pid,p.start,p.key),p]));
  assert.equal(processes.size,r.processes.length,'Duplicate process generation');
  const browserId = identity(browser.pid,browser.birthQpc,browser.processKey);
  function readParts(w) {
    const parts = new Map();
    for (const {Pid,birthQpc,key,Name,ticks} of w.parts) {
      const id = identity(Pid,birthQpc,key);
      const process = processes.get(id);
      assert.ok(!parts.has(id) && process && process.Name === Name && process.start < w.end && w.start < process.end && ticks > 0,
        'Peak part does not bind a unique live process generation');
      parts.set(id,ticks);
    }
    return parts;
  }
  function cpuSplit(parts, ticks) {
    const mainBrowserTicks = parts.get(browserId) ?? 0;
    return {mainBrowserTicks, otherProcessTicks:ticks-mainBrowserTicks};
  }
  const globalParts = globalRows.map(readParts);
  const windows = Object.fromEntries(phases.map(phase => {
    assert.ok(Array.isArray(split[phase]) && split[phase].length === widths.length, `Missing ${phase} phase peaks`);
    return [phase,widths.map((widthMs, i) => {
      const width = Math.floor(widthMs * r.freq / 1000);
      const [from,to] = phase === 'before' ? [r.lo,cut] : phase === 'after' ? [cut,r.hi] :
        [Math.max(r.lo,cut-width+1),Math.min(r.hi,cut+width-1)];
      const w = split[phase][i];
      if (to-from < width) {
        assert.equal(w,null,`Unexpected complete ${phase} window`);
        return null;
      }
      assert.ok(w?.widthMs === widthMs && w.from === from && w.to === to && w.start >= from && w.end <= to,
        `Incorrect ${phase} phase bounds`);
      const peak = readPeak(w,widthMs);
      const parts = readParts(w);
      if (w.start === globalRows[i].start && w.end === globalRows[i].end) {
        assert.deepEqual(parts,globalParts[i],'Same global and phase window has a different process split');
      }
      return {...peak,...cpuSplit(parts,peak.ticks)};
    })];
  }));
  const globalPhases = peaks.map((peak, i) => {
    assert.equal(Math.max(...phases.map(p => windows[p][i]?.ticks ?? -1)),peak.ticks,
      'Renderer phase maxima do not reconcile with the global peak');
    const start = r.lo + peak.offsetTicks;
    const end = start + Math.floor(peak.widthMs * r.freq / 1000);
    const phase = end <= cut ? 'before' : start >= cut ? 'after' : 'crossing';
    assert.equal(windows[phase][i]?.ticks,peak.ticks,'Phase containing the global peak has a different maximum');
    return phase;
  });
  return {rendererBirthOffsetTicks:cut-r.lo, globalPhases,
    globalCpuSplit:globalParts.map((parts,i) => cpuSplit(parts,peaks[i].ticks)),windows};
}

export function compareStartupPeakPairs(manifest, readInput) {
  assert.ok(typeof manifest.scene === 'string' && manifest.scene.trim(), 'Name one matched startup scene');
  assert.ok(digest(manifest.profileSha256) && digest(manifest.baselineBuildSha256));
  const candidate = manifest.candidateBuildSha256;
  assert.ok(candidate === undefined || (digest(candidate) && candidate.toLowerCase() !== manifest.baselineBuildSha256.toLowerCase()));
  assert.ok(manifest.requireInstalled0045Baseline === undefined || typeof manifest.requireInstalled0045Baseline === 'boolean');
  assert.ok(manifest.compareRendererPhases === undefined || typeof manifest.compareRendererPhases === 'boolean');
  assert.ok(manifest.requireCapturedBuildSha256 === undefined || typeof manifest.requireCapturedBuildSha256 === 'boolean');
  assert.ok(Array.isArray(manifest.pairs) && manifest.pairs.length);
  const seen = new Set();
  const images = new Map();
  let geometry, profileName, baselineGame, previousEnd = 0;
  const pairs = manifest.pairs.map(pair => {
    assert.equal(pair.length, 2);
    const order = pair.map(run => run.arm).join('');
    assert.ok((candidate ? ['AA', 'AB', 'BA'] : ['AA']).includes(order), `Unsupported pair: ${order}`);
    const runs = pair.map(run => {
      const build = run.arm === 'A' ? manifest.baselineBuildSha256 : candidate;
      assert.equal(run.buildSha256?.toLowerCase(), build.toLowerCase(), 'Arm build differs');
      assert.ok(digest(run.replaySha256) && digest(run.captureSha256));
      const captureBytes = readInput(run.capture);
      assert.equal(sha256(captureBytes), run.captureSha256.toLowerCase(), 'Capture receipt differs');
      const capture = parse(captureBytes);
      assert.equal(capture.profile?.Hash?.toLowerCase(), manifest.profileSha256.toLowerCase(), 'Recording profile differs');
      assert.ok(typeof capture.profileName === 'string' && capture.profileName.trim(), 'Missing WPR profile selection');
      profileName ??= capture.profileName;
      assert.equal(capture.profileName, profileName, 'WPR profile selection differs');
      assert.ok(capture.status === 'RECORDED_PENDING_REPLAY' &&
        (capture.tempCleaned === undefined || capture.tempCleaned === true) && !capture.cleanupError,
        'Capture not finalized successfully');
      assert.ok(capture.scheduleOnly === true && capture.windowSeconds === 5 && capture.wprStart?.exit === 0 && capture.wprStop?.exit === 0);
      assert.ok(digest(capture.image?.Hash) && digest(capture.etl?.Hash));
      const image = capture.image.Hash.toLowerCase();
      if (manifest.requireCapturedBuildSha256) {
        assert.equal(image, build.toLowerCase(), 'Captured executable differs from the declared arm build');
      }
      if (!images.has(run.arm)) images.set(run.arm, image);
      assert.equal(images.get(run.arm), image, 'Image changed within an arm');
      const bytes = readInput(run.replay);
      assert.equal(sha256(bytes), run.replaySha256.toLowerCase(), 'Replay bytes differ');
      const r = parse(bytes);
      assert.equal(r.etlSha?.toLowerCase(), capture.etl.Hash.toLowerCase(), 'Replay and capture are from different ETLs');
      assert.ok(digest(r.etlSha) && !seen.has(r.etlSha.toLowerCase()), 'Duplicate or invalid ETL identity');
      seen.add(r.etlSha.toLowerCase());
      if (manifest.requireInstalled0045Baseline && run.arm === 'A') {
        assert.equal(image, installed0045Image, 'Expected installed 0.0.45 image in arm A');
        assert.ok(capture.tempCleaned === true && capture.factoryTimeline === false &&
          capture.profileName === 'ControllerReplacement' && capture.profile.Hash.toLowerCase() === installed0045Profile,
          'Expected finalized installed-baseline recording profile');
        assert.ok(typeof run.baselineScene === 'string' && run.baselineScene.trim() && digest(run.baselineSceneSha256),
          'Missing installed baseline scene receipt');
        const sceneBytes = readInput(run.baselineScene);
        const sceneHash = sha256(sceneBytes);
        assert.equal(sceneHash, run.baselineSceneSha256.toLowerCase(), 'Baseline scene receipt differs');
        const scene = parse(sceneBytes);
        const gameImage = typeof scene.gameImage === 'string' ? scene.gameImage.toLowerCase() : null;
        assert.ok(scene.status === 'INSTALLED_BASELINE_PENDING_REPLAY' && /^StartupTrace-[a-f0-9]{12}$/.test(scene.runId) &&
          scene.runId === capture.runId && scene.installedSha256?.toLowerCase() === image &&
          scene.runtimeEtl?.Hash?.toLowerCase() === r.etlSha.toLowerCase() && scene.gameIdentityCheckedAtBothEnds === true &&
          scene.productImprovementProven === false && count(scene.gamePid) && scene.gamePid > 0 &&
          typeof scene.gameBirth === 'string' && /^[1-9][0-9]{16,17}$/.test(scene.gameBirth) &&
          installedGameImages.has(gameImage) && count(scene.session),
          'Installed baseline scene identity differs');
        const pins = scene.checkedFiles;
        const legacyScene = pins?.length === 3 && gameImage === rdr2Image;
        assert.ok(Array.isArray(pins) && (legacyScene || pins.length === 4) && pins.every(pin => typeof pin.Path === 'string' && digest(pin.Hash)),
          'Missing installed baseline sidecar hashes');
        const sidecars = new Map(pins.map(pin => [pin.Path.split(/[\\/]/).at(-1).toLowerCase(), pin.Hash.toLowerCase()]));
        assert.equal(sidecars.get('result.json'), run.captureSha256.toLowerCase(), 'Baseline scene pins a different recording');
        assert.ok(digest(r.inputSha) && sidecars.get('anchors.json') === r.inputSha.toLowerCase() && sidecars.has('launch.json'),
          'Baseline scene pins different startup anchors');
        const bound = r.installedBaseline;
        assert.ok(bound?.sceneReceiptSha256?.toLowerCase() === sceneHash && bound.runId === scene.runId &&
          bound.installedSha256?.toLowerCase() === image && bound.gamePid === scene.gamePid && bound.gameBirth === scene.gameBirth &&
          bound.gameIdentityCheckedAtBothEnds === true && bound.productImprovementProven === false &&
          bound.profileName === capture.profileName && bound.profileSha256?.toLowerCase() === installed0045Profile,
          'Replay lacks matching installed baseline qualification');
        if (!legacyScene) {
          assert.ok(sidecars.has('game-launch.json') && bound.gameLaunchSha256?.toLowerCase() === sidecars.get('game-launch.json') &&
            bound.gameImage?.toLowerCase() === gameImage && bound.session === scene.session,
            'Replay lacks matching game launch qualification');
        }
        if (foregroundGameImages.has(gameImage)) {
          const qpc = bound.gameForegroundQpc;
          assert.ok(count(qpc) && qpc > 0 && qpc <= r.lo && r.lo - qpc <= 2*r.freq,
            'Missing or stale game foreground observation before launch');
        }
        const game = { pid:scene.gamePid, birth:scene.gameBirth, session:scene.session, image:gameImage };
        baselineGame ??= game;
        assert.deepEqual(game, baselineGame, 'Game instance changed across installed baseline recordings');
      }
      assert.ok(r.EventsLost === 0 && [r.lo, r.hi, r.freq, r.cpuCount].every(count) && r.freq > 0 && r.cpuCount > 0);
      assert.equal(r.freq, capture.frequency, 'Capture frequency differs');
      assert.equal(r.hi - r.lo, 5 * r.freq, 'Expected the full five-second search');
      assert.ok(previousEnd <= r.lo, 'Overlapping captures or manifest not in recording order');
      previousEnd = r.hi;
      geometry ??= [r.freq, r.cpuCount];
      assert.deepEqual([r.freq, r.cpuCount], geometry, 'Capture geometry differs');
      const tree = r.scopes.filter(s => s.label === 'dynamic-tree');
      assert.equal(tree.length, 1);
      const { totalCpuTicks, windows } = tree[0];
      assert.ok(count(totalCpuTicks) && totalCpuTicks <= (r.hi - r.lo) * r.cpuCount);
      assert.equal(windows.length, widths.length);
      const readPeak = ({start, end, cpuTicks, parts}, widthMs) => {
        assert.ok([start, end, cpuTicks].every(count) && start >= r.lo && end <= r.hi);
        assert.equal(end - start, Math.floor(widthMs * r.freq / 1000));
        assert.ok(cpuTicks <= totalCpuTicks && cpuTicks <= (end - start) * r.cpuCount);
        assert.ok(Array.isArray(parts) && parts.every(p => count(p.ticks)));
        assert.equal(parts.reduce((sum, p) => sum + p.ticks, 0), cpuTicks, 'Peak process split differs');
        return { widthMs, ticks: cpuTicks, offsetTicks: start - r.lo };
      };
      const globalRows = widths.map(widthMs => {
        const hits = windows.filter(w => w.widthMs === widthMs);
        assert.equal(hits.length, 1);
        return hits[0];
      });
      const peaks = globalRows.map((w,i) => readPeak(w,widths[i]));
      return { arm: run.arm, imageSha256: image, etlSha: r.etlSha, totalCpuTicks, peaks,
        ...(manifest.compareRendererPhases && { rendererPhases:readPhasePeaks(r,peaks,globalRows,readPeak) }) };
    });
    const [a, b] = order === 'BA' ? [...runs].reverse() : runs;
    const rendererPhaseDeltas = manifest.compareRendererPhases && Object.fromEntries(phases.map(phase => [phase,
      a.rendererPhases.windows[phase].map((peak,i) => {
        const next = b.rendererPhases.windows[phase][i];
        return peak && next ? next.ticks - peak.ticks : null;
      })]));
    return { order, runs, deltas: [...a.peaks.map((p, i) => b.peaks[i].ticks - p.ticks), b.totalCpuTicks - a.totalCpuTicks],
      ...(rendererPhaseDeltas && {rendererPhaseDeltas}) };
  });
  const controls = pairs.filter(p => p.order === 'AA');
  const trials = pairs.filter(p => p.order !== 'AA');
  assert.ok(controls.length, 'Missing A/A controls');
  if (candidate) assert.ok(['AB', 'BA'].every(order => trials.some(p => p.order === order)), 'Require both AB and BA');
  const metrics = ['peak10', 'peak25', 'peak100', 'total5s'].map((metric, i) => {
    const aa = controls.flatMap(p => p.runs.map(r => i < 3 ? r.peaks[i].ticks : r.totalCpuTicks));
    const deltas = trials.map(p => p.deltas[i]);
    const spread = Math.max(...aa) - Math.min(...aa);
    return { metric, controlSpreadTicks: spread, controlSpreadCpuMs: 1000 * spread / geometry[0],
      ...(candidate && { medianCandidateMinusBaselineTicks: median(deltas), lowerPairs: deltas.filter(d => d < 0).length,
        belowObservedControlSpreadPairs: deltas.filter(d => d < -spread).length }) };
  });
  return { status: candidate ? 'PAIRED_OBSERVATION_ONLY' : 'CONTROL_OBSERVATION_ONLY', scene: manifest.scene,
    ...(baselineGame && { installedBaselineGame: baselineGame }),
    freq: geometry[0], pairs, metrics, productImprovementProven: false,
    limitation: 'Scene and overall build identity are declared by the caller. Control spread is descriptive; verify recording provenance, first frame and usable input separately.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Usage: node Compare-StartupPeakPairs.mjs <manifest.json | ->');
  const input = process.argv[2];
  const dir = input === '-' ? process.cwd() : dirname(resolve(input));
  const manifest = JSON.parse(readFileSync(input === '-' ? 0 : input, 'utf8').replace(/^\uFEFF/, ''));
  console.log(JSON.stringify(compareStartupPeakPairs(manifest, file => readFileSync(resolve(dir, file))), null, 2));
}
