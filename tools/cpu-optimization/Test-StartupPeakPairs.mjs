import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compareStartupPeakPairs } from './Compare-StartupPeakPairs.mjs';

const sha = c => c.repeat(64);
const profileSha256 = sha('a'), baselineBuildSha256 = sha('b'), candidateBuildSha256 = sha('c');
const files = new Map();
const put = (path, value) => {
  const bytes = Buffer.from(JSON.stringify(value));
  files.set(path, bytes);
  return createHash('sha256').update(bytes).digest('hex');
};
function run(id, arm, ticks, {lost=0, mismatched=false, offset=5, lostPart=false,
  status='RECORDED_PENDING_REPLAY', profileName='ControllerReplacement', tempCleaned=true}={}) {
  const lo = id * 6000, etlSha = id.toString(16).padStart(64,'0'), capture = `c${id}`, replay = `r${id}`;
  const captureSha256 = put(capture, {profile:{Hash:profileSha256}, profileName, status, tempCleaned, scheduleOnly:true, windowSeconds:5,
    frequency:1000, wprStart:{exit:0}, wprStop:{exit:0}, image:{Hash:sha('e')}, etl:{Hash:mismatched?sha('f'):etlSha}});
  const replaySha256 = put(replay, {lo, hi:lo+5000, etlSha, EventsLost:lost, freq:1000, cpuCount:8,
    scopes:[{label:'dynamic-tree', totalCpuTicks:100+ticks, windows:[10,25,100].map(widthMs => ({widthMs,
      start:lo+offset, end:lo+offset+widthMs, cpuTicks:ticks, parts:[{ticks:lostPart?ticks-1:ticks}]}))}]});
  return {arm, buildSha256:arm==='A'?baselineBuildSha256:candidateBuildSha256, capture, replay, captureSha256, replaySha256};
}
const manifest = {scene:'model', profileSha256, baselineBuildSha256, candidateBuildSha256, pairs:[
  [run(1,'A',42),run(2,'A',40)], [run(3,'A',40),run(4,'B',36,{offset:200})], [run(5,'B',38),run(6,'A',44)],
]};
const compare = (input=manifest) => compareStartupPeakPairs(input, p => files.get(p));
const result = compare();
const strictManifest = structuredClone(manifest);
strictManifest.requireCapturedBuildSha256 = true;
assert.throws(() => compare(strictManifest), /Captured executable differs from the declared arm build/);
for (const run of strictManifest.pairs.flat()) {
  const capture = JSON.parse(files.get(run.capture));
  capture.image.Hash = run.buildSha256;
  run.captureSha256 = put(`strict-${run.capture}`, capture);
  run.capture = `strict-${run.capture}`;
}
assert.deepEqual(compare(strictManifest).metrics, result.metrics);
assert.equal(result.productImprovementProven,false);
assert.deepEqual(result.pairs.map(p => [p.order,p.deltas[0]]),[['AA',-2],['AB',-4],['BA',-6]]);
assert.equal(result.pairs[1].runs[1].peaks[2].offsetTicks,200);
assert.deepEqual(result.metrics.map(m => [m.controlSpreadTicks,m.medianCandidateMinusBaselineTicks,m.belowObservedControlSpreadPairs]),
  Array.from({length:4}, () => [2,-5,2]));
for (const change of [m=>m.pairs.pop(), m=>m.pairs.shift(), m=>m.pairs.reverse(), m=>m.pairs[1][1].replaySha256=sha('0'),
  m=>m.pairs[1][1]=run(7,'B',36,{mismatched:true}), m=>m.pairs[1][1]=run(4,'B',36,{lost:1}),
  m=>m.pairs[1][1]=run(4,'B',36,{lostPart:true}), m=>m.pairs[0][1]=m.pairs[0][0]]) {
  const bad=structuredClone(manifest);
  change(bad);
  assert.throws(() => compare(bad));
  run(4,'B',36,{offset:200});
}
for (const [options, message] of [
  [{status:'FAILED_OR_INCOMPLETE'}, /not finalized successfully/],
  [{tempCleaned:false}, /not finalized successfully/],
  [{profileName:'OtherProfileInSameFile'}, /WPR profile selection differs/],
  [{profileName:null}, /Missing WPR profile selection/],
]) {
  const bad=structuredClone(manifest);
  bad.pairs[1][1]=run(4,'B',36,options);
  assert.throws(() => compare(bad), message);
}
const installedProfile = '45370614d9ae8dc8a2fd3c4cb71d7ea1a78fe7329143e261f3494be1e9f180a7';
const installedImage = '9c919befbea3650e298535f5615b651e2ede15df836847ede5e2c542cb23945e';
const rdr2Image = 'D:\\Game\\Red Dead Redemption 2\\RDR2.exe';
const wuxiaImage = 'D:\\Game\\xkfyz\\wuxia.exe';
const ck3Image = 'D:\\Game\\CK3\\binaries\\ck3.exe';
function installedRun(id, {gamePid=100, gameBirth='134407746256860785', gameImage=rdr2Image,
  handoff=gameImage !== rdr2Image, foregroundOffset=-20, staleHandoff=false, staleAnchor=false, staleRecording=false, staleReplay=false, tempCleaned=true}={}) {
  const entry = run(id,'A',42);
  const capture = JSON.parse(files.get(entry.capture));
  const replay = JSON.parse(files.get(entry.replay));
  const runId = `StartupTrace-${String(id).padStart(12,'0')}`;
  Object.assign(capture, {runId, profile:{Hash:installedProfile}, image:{Hash:installedImage}, tempCleaned, factoryTimeline:false});
  entry.captureSha256 = put(entry.capture,capture);
  replay.inputSha = sha('d');
  const scene = {status:'INSTALLED_BASELINE_PENDING_REPLAY',runId,installedSha256:installedImage,runtimeEtl:{Hash:replay.etlSha},
    gamePid,gameBirth,gameImage,session:1,
    gameIdentityCheckedAtBothEnds:true,productImprovementProven:false,checkedFiles:[
      {Path:'G:\\evidence\\RESULT.json',Hash:staleRecording?sha('e'):entry.captureSha256},
      {Path:'G:/evidence/ANCHORS.json',Hash:staleAnchor?sha('e'):replay.inputSha},
      {Path:'G:\\evidence\\LAUNCH.json',Hash:sha('c')},
    ]};
  if (handoff) scene.checkedFiles.push({Path:'G:\\evidence\\GAME-LAUNCH.json',Hash:sha('b')});
  entry.baselineScene = `s${id}`;
  entry.baselineSceneSha256 = put(entry.baselineScene,scene);
  replay.installedBaseline = {runId,sceneReceiptSha256:staleReplay?sha('e'):entry.baselineSceneSha256,installedSha256:installedImage,
    gamePid,gameBirth,gameIdentityCheckedAtBothEnds:true,productImprovementProven:false,profileName:capture.profileName,profileSha256:installedProfile};
  if (handoff) Object.assign(replay.installedBaseline,{gameImage,session:1,gameLaunchSha256:sha(staleHandoff?'a':'b')});
  if ([wuxiaImage,ck3Image].includes(gameImage) && foregroundOffset !== null) replay.installedBaseline.gameForegroundQpc = replay.lo+foregroundOffset;
  entry.replaySha256 = put(entry.replay,replay);
  return entry;
}
const installed = {scene:'installed game control fixture',requireInstalled0045Baseline:true,profileSha256:installedProfile,
  baselineBuildSha256,pairs:[[installedRun(8),installedRun(9)]]};
assert.deepEqual(compare(installed).installedBaselineGame, {pid:100,birth:'134407746256860785',session:1,image:rdr2Image.toLowerCase()});
for (const [options, message] of [
  [{gamePid:101}, /Game instance changed/],
  [{gameBirth:'134407746256860786'}, /Game instance changed/],
  [{gameImage:wuxiaImage}, /Game instance changed/],
  [{gameImage:wuxiaImage,handoff:false}, /sidecar hashes/],
  [{gameImage:wuxiaImage,staleHandoff:true}, /matching game launch qualification/],
  [{gameImage:'D:\\Other\\wuxia.exe'}, /scene identity differs/],
  [{staleAnchor:true}, /different startup anchors/],
  [{staleRecording:true}, /different recording/],
  [{staleReplay:true}, /lacks matching installed baseline qualification/],
  [{tempCleaned:false}, /not finalized successfully|Expected finalized/],
]) {
  const bad = structuredClone(installed);
  bad.pairs[0][1] = installedRun(9,options);
  assert.throws(() => compare(bad),message);
}
for (const gameImage of [wuxiaImage,ck3Image]) {
  const foregroundGame = {...installed,pairs:[[installedRun(10,{gameImage}),installedRun(11,{gameImage})]]};
  assert.equal(compare(foregroundGame).installedBaselineGame.image,gameImage.toLowerCase());
  for (const foregroundOffset of [null,1,-2001,-0.5]) {
    const bad = structuredClone(foregroundGame);
    bad.pairs[0][1] = installedRun(11,{gameImage,foregroundOffset});
    assert.throws(() => compare(bad), /Missing or stale game foreground observation/);
  }
}
const noScene = structuredClone(installed);
noScene.pairs[0][1] = installedRun(9);
delete noScene.pairs[0][1].baselineScene;
assert.throws(() => compare(noScene), /Missing installed baseline scene receipt/);
const staleScene = structuredClone(installed);
staleScene.pairs[0][1].baselineSceneSha256 = sha('0');
assert.throws(() => compare(staleScene), /Baseline scene receipt differs/);
function candidateRun(id) {
  const entry = run(id,'B',37);
  const capture = JSON.parse(files.get(entry.capture));
  capture.profile.Hash = installedProfile;
  entry.captureSha256 = put(entry.capture,capture);
  return entry;
}
const installedTrials = {...installed,candidateBuildSha256,pairs:[
  [installedRun(1),installedRun(2)], [installedRun(3),candidateRun(4)], [candidateRun(5),installedRun(6)],
]};
const installedResult = compare(installedTrials);
assert.deepEqual(installedResult.pairs.map(p => [p.order,p.deltas[0]]),[['AA',0],['AB',-5],['BA',-5]]);
assert.equal(installedResult.productImprovementProven,false);
installedTrials.pairs[2][1]=installedRun(6,{gamePid:101});
assert.throws(() => compare(installedTrials), /Game instance changed/);
function phaseRun(id, offset, mutate = () => {}) {
  const entry = run(id,'A',42,{offset});
  const replay = JSON.parse(files.get(entry.replay));
  const {lo,hi} = replay;
  const cut = lo+100;
  const process = (pid,start,key,Parent) => ({Pid:pid,Parent,start,end:hi,key,Name:'msedgewebview2.exe'});
  replay.processes = [process(101,lo+1,'a',99),process(102,cut,'b',101)];
  const part = (ticks, renderer = false) => {
    const {Pid,start:birthQpc,key,Name} = replay.processes[Number(renderer)];
    return {Pid,birthQpc,key,Name,ticks};
  };
  const parts = (ticks, after) => after ? [part(ticks-12),part(12,true)] : [part(ticks)];
  for (const w of replay.scopes[0].windows) w.parts = parts(w.cpuTicks,w.start >= cut);
  const split = {pid:102,birthQpc:cut,processKey:'b',browser:{pid:101,birthQpc:lo+1,processKey:'a'}};
  for (const phase of ['before','crossing','after']) split[phase] = [10,25,100].map(widthMs => {
    const [from,to] = phase === 'before' ? [lo,cut] : phase === 'after' ? [cut,hi] : [cut-widthMs+1,cut+widthMs-1];
    const globalPhase = lo+offset+widthMs <= cut ? 'before' : lo+offset >= cut ? 'after' : 'crossing';
    const cpuTicks = phase === globalPhase ? 42 : 30;
    const start = phase === globalPhase ? lo+offset : from;
    return {widthMs,from,to,start,end:start+widthMs,cpuTicks,parts:parts(cpuTicks,phase==='after')};
  });
  replay.rendererBirthPeaks = split;
  mutate(replay,split);
  entry.replaySha256 = put(entry.replay,replay);
  return entry;
}
const phaseControls = {scene:'phase fixture',profileSha256,baselineBuildSha256,compareRendererPhases:true,
  pairs:[[phaseRun(1,5),phaseRun(2,200)]]};
const phaseResult = compare(phaseControls).pairs[0];
assert.deepEqual(phaseResult.runs.map(r=>r.rendererPhases.globalPhases),[['before','before','crossing'],['after','after','after']]);
assert.deepEqual(phaseResult.runs.map(r=>r.rendererPhases.globalCpuSplit), [
  Array.from({length:3},()=>({mainBrowserTicks:42,otherProcessTicks:0})),
  Array.from({length:3},()=>({mainBrowserTicks:30,otherProcessTicks:12})),
]);
assert.equal(phaseResult.runs[0].rendererPhases.windows.after[0].mainBrowserTicks,18);
assert.deepEqual(phaseResult.rendererPhaseDeltas,{before:[-12,-12,0],crossing:[0,0,-12],after:[12,12,12]});
for (const [mutate,message] of [
  [(r,s)=>s.processKey='f', /process generations do not bind/],
  [(r,s)=>s.crossing[0].from--, /Incorrect crossing phase bounds/],
  [(r,s)=>s.after[1].parts[0].ticks--, /Peak process split differs/],
  [(r,s)=>s.after[1].parts[0].birthQpc++, /unique live process generation/],
  [(r,s)=>{s.after[1].parts[0].ticks++;s.after[1].parts[1].ticks--}, /different process split/],
  [(r,s)=>{const w=s.after[0];w.start++;w.end++;w.cpuTicks--;w.parts[0].ticks--}, /maxima do not reconcile/],
  [(r,s)=>{const w=s.after[0];w.start++;w.end++;w.cpuTicks--;w.parts[0].ticks--;s.before[0].cpuTicks=42;s.before[0].parts[0].ticks=42},
    /Phase containing the global peak/],
]) {
  const bad = structuredClone(phaseControls);
  bad.pairs[0][1] = phaseRun(2,200,mutate);
  assert.throws(()=>compare(bad),message);
}
console.log('PASS paired startup peaks: historical pairing, installed controls, phase relocation, and provenance refusals');
