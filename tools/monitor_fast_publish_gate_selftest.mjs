// The former RTSS fast lane was removed. This entry checks the current FPS publication path.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 1 && args[0] === '--stdout'));
const main = fs.readFileSync('native/main.cpp', 'utf8').replaceAll('\r\n', '\n');
const header = fs.readFileSync('native/monitor_frame_output.h', 'utf8');
const workerStart = main.indexOf('static void nativeMonitorLoop() {');
const workerEnd = main.indexOf('static bool nativeMonitorSetMode(', workerStart);
assert(workerStart >= 0 && workerEnd > workerStart, 'Missing Native monitor worker');
const worker = main.slice(workerStart, workerEnd);
const frameStart = worker.indexOf('const char* losslessWindowEvidence=');
const frameEnd = worker.indexOf('const auto hwInfoHealth', frameStart);
assert(frameStart >= 0 && frameEnd > frameStart, 'Missing HWiNFO frame publication block');
const frame = worker.slice(frameStart, frameEnd);

function ordered(text, ...anchors) {
  let offset = 0;
  return anchors.every(anchor => {
    const index = text.indexOf(anchor, offset);
    if (index === -1) return false;
    offset = index + anchor.length;
    return true;
  });
}

const checks = {
  removedFastLaneStaysRemoved: !/g_monitorFastFrames|frameOutput\.sampleRtss|monitorSnapshotPublishFrames/.test(worker),
  oneHwinfoReadAndOneFrameRender: (worker.match(/\bmonitorReadHWiNFO\(/g) || []).length === 1 &&
    (worker.match(/\bframeOutput\.writePacketText\(/g) || []).length === 1,
  admittedGameOwnsFrame: ordered(frame, 'if (fps) {', 'frameOutput.bind(game.pid,game.processCreated,nowMs)',
    'if (!collectionPowerCurrent()) continue;', 'if (game.pid && game.processCreated)',
    'frameOutput.writePacketText(nowMs,monitorFpsText)'),
  sharedDisplayedTarget: worker.split('targetMatches(hw.displayedTargetCaption.data(), game.name)').length===2 &&
    ordered(worker,'displayedTargetMatches = fps && ((top && game.pid) || hasDisplayed)',
      'targetMatches(hw.displayedTargetCaption.data(), game.name)', 'game.pid && displayedTargetMatches && frameOutput.acceptsControlPoll(',
      'displayedMatches = hasDisplayed && displayedTargetMatches;'),
  hwinfoFreshnessAndTargetGateFrame: ordered(frame, 'presentedFresh = monitorFpsPayloadAllowed(',
    'presentedAllowed = presentedFresh && presentedMatches;', 'displayedFresh = hw.displayedFps >= 1 &&',
    'displayedAllowed = displayedFresh && displayedMatches;',
    'if (!hwHealthy)', 'frameOutput.hardwareUnavailable()',
    'else if (game.pid && (presentedAllowed || displayedAllowed || scaled))', 'frameOutput.hardware('),
  guardedFilePublication: ordered(frame, 'frameOutput.writePacketText(nowMs,monitorFpsText)',
    'if (!collectionPowerCurrent()) continue;', 'monitorWriteSnapshotGuarded(MONITOR_FPS_HB',
    'if (!collectionPowerCurrent()) continue;', 'if (!monitorFpsText.empty())',
    'monitorWriteSnapshotGuarded(MONITOR_FPS_JSON', 'monitorFpsText, collectionPowerCurrent)',
    'else monitorDeleteSnapshotGuarded(MONITOR_FPS_JSON, collectionPowerCurrent);'),
  fpsDemandEdgeRetiresProof: ordered(worker, 'if (iterFpsEpoch != lastFpsEpoch) {',
    'gameDetection.reset();', 'frameOutput.reset();', 'lastFpsEpoch = iterFpsEpoch;',
    'if (!fps) ymcc::monitorsnapshot::discard(monitorFpsText);') &&
    !frame.includes('frameOutput.reset()'),
  fpsDisabledClearsFiles: ordered(frame, '} else {\n            monitorDeleteSnapshotGuarded(MONITOR_FPS_JSON, collectionPowerCurrent);',
    'monitorDeleteSnapshotGuarded(MONITOR_FPS_HB, collectionPowerCurrent);', 'game = {};'),
  sharedSnapshotCarriesCurrentPowerAndFrames: ordered(frame, 'if (!sharedPowerLifecycleCurrent(collectionPower)) continue;',
    'monitorSnapshotPublish(iterGeneration, top, fps, hwHealthy,', 'monitorTopText, monitorFpsText, collectionPower)'),
  frameHelpersExist: ['hardware', 'hardwareUnavailable', 'writePacketText'].every(name =>
    new RegExp(`\\bvoid ${name}\\(`).test(header)),
};
const result = {
  ok: Object.values(checks).every(Boolean),
  checks,
  scope: 'Static source routing for current HWiNFO FPS publication',
};
if (args.length === 0) {
  const task = path.resolve(process.env.YMCC_FAST_GATE_OUT ||
    '../../../Build/Tasks/YMCC-Steam-HUD-ProBE/monitor-fast-publish-gate-20261016');
  fs.mkdirSync(task, { recursive: true });
  fs.writeFileSync(path.join(task, 'WIRING-RESULT.json'), JSON.stringify(result, null, 2));
}
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exitCode = 2;
