import {withMonitorModelOutput,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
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
  oneRoutineReadPlusGuardedRefocus: (worker.match(/\bmonitorReadHWiNFO\(/g) || []).length === 2 &&
    ordered(worker,'monitorReadHWiNFO(hw,&hwParseReuse,','frameOutput.writePacketText(nowMs,monitorFpsText)',
      'if(!monitorFpsText.empty()||!hwHealthy||!game.pid||!game.processCreated||game.name.empty()||scaled)',
      'fpsRefocus.missing(', 'monitorReadHWiNFO(hw,nullptr,game.name,false,true,0,&frame)') &&
    (worker.match(/\bframeOutput\.writePacketText\(/g) || []).length === 1,
  admittedGameOwnsFrame: ordered(frame, 'if (fps) {', 'frameOutput.bind(game.pid,game.processCreated,nowMs)',
    'if (!collectionPowerCurrent()) continue;', 'if (game.pid && game.processCreated)',
    'frameOutput.writePacketText(nowMs,monitorFpsText)'),
  sharedDisplayedTarget: worker.split('match(hw.displayedTargetCaption.data(), game.name)').length===3 &&
    ordered(worker,'displayedTarget = fps && ((top && game.pid) || hasDisplayed)',
      'match(hw.displayedTargetCaption.data(), game.name)', 'const bool controlPoll=fps && hwHealthy && game.pid && game.processCreated &&',
      'frameOutput.acceptsControlPoll(game.pid,game.processCreated,hw.producerPollTime,nowMs);',
      'const bool displayedGame=controlPoll && hasDisplayed && displayedTarget==TargetMatch::Exact;',
      'const bool presentedGame=controlPoll && hw.fpsSensor && hw.presentedAverage &&',
      '(hasDisplayed && std::strcmp(hw.fpsTargetCaption.data(),hw.displayedTargetCaption.data())==0',
      '? displayedGame : ymcc::monitorpresented::match(hw.fpsTargetCaption.data(),game.name)==TargetMatch::Exact);',
      'gameRates(hw,presentedGame,displayedGame);',
      '(presentedGame || displayedGame) ? game.pid : 0',
      'bindSpireDisplay(', 'displayedTarget = ymcc::monitorpresented::match(hw.displayedTargetCaption.data(), game.name)',
      'hasDisplayed && std::strcmp(hw.fpsTargetCaption.data(), hw.displayedTargetCaption.data()) == 0',
      '? displayedTarget : ymcc::monitorpresented::match(hw.fpsTargetCaption.data(), game.name)',
      'displayedMatches = hasDisplayed && displayedTarget == TargetMatch::Exact;',
      '(hasPresented ? presentedTarget : displayedTarget) == TargetMatch::Foreign'),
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
    'monitorSnapshotPublish(iterGeneration, top, fps, hwHealthy,', 'monitorTopText, monitorFpsText, collectionPower, fpsGap)'),
  currentOnlyIsDisplayOnly: ordered(frame, 'frameOutput.bind(game.pid,game.processCreated,nowMs)',
    '!scaled && !presentedAllowed && !displayedAllowed && hw.hudDisplayedCurrent>=1',
    'if (!hwHealthy)', 'else if (game.pid && currentOnly)', 'frameOutput.hardware(hw.producerPollTime,hw.hudDisplayedCurrent,-1',
    'frameOutput.writePacketText(nowMs,monitorFpsText)', 'if (monitorFpsText.empty())', 'missingRowStatus(bound,hwHealthy'),
  frameHelpersExist: ['hardware', 'hardwareUnavailable', 'writePacketText'].every(name =>
    new RegExp(`\\bvoid ${name}\\(`).test(header)),
};
const result = {
  ok: Object.values(checks).every(Boolean),
  checks,
  scope: 'Static source routing for current HWiNFO FPS publication',
};
if (!args.length && process.env.YMCC_FAST_GATE_OUT) {
  await withMonitorModelOutput(process.env.YMCC_FAST_GATE_OUT, 'fast-gate', async task => {
    fs.writeFileSync(path.join(task, 'WIRING-RESULT.json'), monitorReportJson(result), {flag:'wx'});
  });
}
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exitCode = 2;
