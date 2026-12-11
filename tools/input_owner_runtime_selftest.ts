import { InputOwnerRuntime } from '../src/bridge/inputOwnerRuntime';
import { realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
const owner = new InputOwnerRuntime();
if (owner.start().owner !== 'game-consumer') throw new Error('runtime owner did not start in game mode');
const foreground = owner.summon();
if (foreground.owner !== 'ymcc-frontend' || foreground.gameInputCount !== 0 || foreground.ymccActionCount !== 0) throw new Error('foreground commit invariant failed');
const action = owner.semanticAction();
if (action.gameInputCount !== 0 || action.ymccActionCount !== 1 || action.heldCleared || action.chordCleared || action.shiftCleared) throw new Error('semantic action accounting failed');
const beforeSourceRemove = owner.snapshot();
const sourceRemoved = owner.sourceRemoved();
if (sourceRemoved.epoch !== beforeSourceRemove.epoch || sourceRemoved.owner !== 'ymcc-frontend' || sourceRemoved.sourceAdmission || sourceRemoved.sourcePresent || !sourceRemoved.rearmRequired || !sourceRemoved.heldCleared || !sourceRemoved.chordCleared || !sourceRemoved.shiftCleared) throw new Error('physical source removal incorrectly released owner/epoch');
if (owner.semanticAction().ymccActionCount !== 0) throw new Error('source-suppressed semantic action was accepted');
let absentSourceRearmRejected = false;
try { owner.rearmSource(); } catch (error) {
  if (!(error instanceof Error) || error.message !== 'rearm-without-physical-source') throw error;
  absentSourceRearmRejected = true;
}
if (!absentSourceRearmRejected || JSON.stringify(owner.snapshot()) !== JSON.stringify(sourceRemoved)) throw new Error('absent source rearm changed admission or owner state');
const sourceInserted = owner.sourceInserted();
if (sourceInserted.sourceAdmission || !sourceInserted.sourcePresent || !sourceInserted.rearmRequired) throw new Error('source insert auto-rearmed owner');
for (const transition of ['summon', 'dismiss'] as const) {
  if (JSON.stringify(owner[transition]()) !== JSON.stringify(sourceInserted)) throw new Error(`${transition} bypassed explicit source rearm`);
}
owner.stop('blur');
const blockedStart = owner.start();
if (blockedStart.owner !== 'none' || blockedStart.sourceAdmission || !blockedStart.rearmRequired || blockedStart.epoch !== sourceInserted.epoch + 1) throw new Error('focus/start path bypassed explicit source rearm');
const rearmed = owner.rearmSource();
if (!rearmed.sourceAdmission || rearmed.epoch !== beforeSourceRemove.epoch + 2) throw new Error('explicit source rearm invariant failed');
const stopped = owner.stop('blur');
if (stopped.owner !== 'none' || stopped.gameInputCount !== 0 || stopped.ymccActionCount !== 0 || !stopped.heldCleared || !stopped.chordCleared || !stopped.shiftCleared || stopped.epoch !== 5 || stopped.sourceAdmission) throw new Error('stop recovery invariant failed');
const evidence = JSON.stringify({
  evidenceId: 'S-21-INPUT-OWNER-RUNTIME-20260903', status: 'PASS', systemMutation: false,
  contract: { foregroundGameInputCount: 0, foregroundYmccActionCount: '>0', physicalSourceRemoveNoRelease: true, absentSourceRearmRejected, insertRequiresExplicitRearm: true, pendingSummonAndDismissDoNotRearm: true, stopOwner: 'none', freshEpoch: true, heldChordShiftCleared: true },
  snapshots: { start: { owner: 'game-consumer', epoch: 1 }, foreground, action, beforeSourceRemove, sourceRemoved, sourceInserted, rearmed, stopped },
  limitation: 'Renderer mirror does not revoke another process XInput access; external game-consumer isolation remains UNENCLOSED.',
}, null, 2);
const args = process.argv.slice(2);
if (args.length === 0) {
  console.log(evidence);
} else {
  if (args.length !== 2 || args[0] !== '--evidence' || !args[1]) {
    throw new Error('usage: input_owner_runtime_selftest [--evidence <new-file>]');
  }
  const workspace = realpathSync('G:/YeManCC-Work');
  const output = resolve(args[1]);
  const parent = realpathSync(dirname(output));
  const pathFromWorkspace = relative(workspace, parent);
  if (isAbsolute(pathFromWorkspace) || pathFromWorkspace.split(/[\\/]/)[0] === '..') {
    throw new Error('evidence must stay inside G:/YeManCC-Work');
  }
  const evidencePath = join(parent, basename(output));
  writeFileSync(evidencePath, evidence + '\n', { flag: 'wx' });
  console.log(`input owner runtime selftest: PASS (${evidencePath})`);
}
