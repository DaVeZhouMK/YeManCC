import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../CustomSteamLibrary/workspace-ui/app.js', import.meta.url), 'utf8');
const code = (start, end) => {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert(from >= 0 && to > from, start);
  return source.slice(from, to);
};
const game = { gameDirectory: 'D:/Games/Fixture', primaryExecutable: 'D:/Games/Fixture/Game.exe' };
const appid = '3229614371', gameid = ((BigInt(appid) << 32n) | 0x02000000n).toString();
const accountId = '19627', shortcutsVdf = 'D:/Steam/userdata/19627/config/shortcuts.vdf';
const hash = 'b'.repeat(64), after = 'c'.repeat(64);
const account = { accountId, shortcutsVdf, realSteamTarget: true, shortcutsVdfExists: true };
const editor = { classList: { contains: () => false } };

function fixture({ restore = false, present = true, running = [false, false], confirm, reply } = {}) {
  const calls = [], notices = [], refresh = [];
  const row = { ...game, status: 'already-in-steam', shortcutLifetime: restore ? 'managed' : 'ordinary',
    shortAppId: appid, longAppId: gameid, steamStoreAppId: 12345 };
  const snapshot = { shortcutLifetimePlanFresh: true, shortcutLifetimeApplyAvailable: present,
    steamPlan: { accountId, shortcutsVdf, items: [row] }, steamAccounts: { accounts: [{ ...account }] } };
  const sandbox = vm.createContext({ snapshot, editDraft: { original: game }, editPresentationEpoch: 1,
    editorShortcutLifetimeRequest: null, silentSteamReconcileRevision: 0, discovery: null, busy: { classList: { contains: () => true } },
    $: selector => selector === '#edit-modal' ? editor : { disabled: false },
    editorSteamMembership: () => 'joined', editorSteamPlanRow: () => row,
    currentSteamAccountDiscovery: () => sandbox.discovery, activeWorkspaceModal: () => editor,
    activeCardOperation: () => null, libraryRenderAllowed: () => true, renderEditorShortcutLifetime: () => {},
    captureSteamActionContext: () => ({ dataRoot: 'D:/Data' }), steamActionContextCurrent: () => true,
    gameDisplayName: () => 'Game fixture', showSteamAddNotice: (...args) => notices.push(args),
    scheduleSilentRefresh: args => refresh.push(args), askConfirm: async (...args) => confirm ? confirm(sandbox, ...args) : true,
    invoke: async (command, args) => {
      calls.push([command, args && JSON.parse(JSON.stringify(args))]);
      if (command === 'steamCommitPreflight') return { steamRunning: running.shift() };
      const committed = !command.startsWith('plan');
      const result = { committed, accountId, shortcutsVdf, appid: Number(appid), gameid,
        transactionId: '1-2-3', beforeSha256: hash, currentSha256: hash, afterSha256: after };
      return reply ? reply(result, command) : result;
    }
  });
  vm.runInContext(code('function normalizedUiPath(', '\n') + '\n' +
    code('function editorShortcutLifetimeTarget(', 'function renderEditorShortcutLifetime(') +
    code('async function requestEditorShortcutLifetime(', "$('#edit-steam-shortcut-lifetime').addEventListener"), sandbox);
  return { sandbox, calls, names: () => calls.map(([name]) => name), notices, refresh, row,
    target: () => sandbox.editorShortcutLifetimeTarget(), run: () => sandbox.requestEditorShortcutLifetime() };
}

test('ordinary exact card previews, reconfirms closure and writes once', async () => {
  const f = fixture();
  await f.run();
  assert.deepEqual(f.names(), ['steamCommitPreflight', 'planSteamShortcutLifetime', 'steamCommitPreflight', 'applySteamShortcutLifetime']);
  assert.deepEqual(f.calls[3][1], { accountId, appid, gameid, shortcutsVdf, originalExecutable: game.primaryExecutable,
    currentSha256: hash, steamClosedConfirmed: true });
  assert.equal(f.notices[0][1], false);
  assert.equal(f.refresh.length, 1);
  assert.equal(f.sandbox.silentSteamReconcileRevision, 1);
  assert.equal(f.target(), null);
});

test('restore uses the durable ticket and current fingerprint without a launcher', async () => {
  const f = fixture({ restore: true, present: false, reply: result => ({ ...result, beforeSha256: result.committed ? hash : after }) });
  await f.run();
  assert.equal(f.names()[1], 'planRestoreSteamShortcutLifetime');
  assert.equal(f.calls[1][1].transactionId, undefined);
  assert.equal(f.names()[3], 'restoreSteamShortcutLifetime');
  assert.equal(f.calls[3][1].transactionId, '1-2-3');
  assert.equal(f.calls[3][1].currentSha256, hash);
});

for (const [name, invalidate] of [
  ['cached or fallback view', f => { f.sandbox.snapshot.shortcutLifetimePlanFresh = false; }],
  ['ordinary card without package support', f => { f.sandbox.snapshot.shortcutLifetimeApplyAvailable = false; }],
  ['rounded GameID', f => { f.row.longAppId = Number(gameid); }],
  ['wrong full GameID', f => { f.row.longAppId = '10297924097878786048'; }],
  ['card conflict', f => { f.row.status = 'shortcut-id-conflict'; }],
  ['native membership', f => { f.sandbox.editorSteamMembership = () => 'native'; }],
  ['ambiguous same-account installations', f => { f.sandbox.snapshot.steamAccounts.accounts.push({ ...account, shortcutsVdf: 'C:/Other/shortcuts.vdf' }); }],
  ['late account discovery', f => { f.sandbox.discovery = { accounts: [{ ...account, accountId: '19628' }] }; }]
]) test(`reject ${name}`, async () => {
  const f = fixture(); invalidate(f);
  assert.equal(f.target(), null);
  await f.run(); assert.deepEqual(f.names(), []);
});

test('online on entry or reopened during confirmation never writes', async () => {
  for (const running of [[true], [false, true], [undefined]]) {
    const f = fixture({ running });
    await f.run();
    assert(f.calls.every(([command]) => command !== 'applySteamShortcutLifetime'));
    assert.equal(f.notices[0][1], true);
    assert.equal(f.refresh.length, 0);
  }
});

test('cancel, switch card, or switch account retire the preview', async () => {
  for (const confirm of [() => false, sandbox => { sandbox.editPresentationEpoch++; return true; },
    sandbox => { sandbox.snapshot.steamPlan.accountId = '19628'; return true; }]) {
    const f = fixture({ confirm });
    await f.run();
    assert.deepEqual(f.names(), ['steamCommitPreflight', 'planSteamShortcutLifetime']);
  }
});

test('a concurrent click cannot submit a second preview or write', async () => {
  let accept;
  const f = fixture({ confirm: () => new Promise(resolve => { accept = resolve; }) });
  const first = f.run();
  await f.run();
  while (!accept) await Promise.resolve();
  accept(true);
  await first;
  assert.equal(f.names().filter(name => name === 'applySteamShortcutLifetime').length, 1);
  assert.equal(f.names().filter(name => name === 'planSteamShortcutLifetime').length, 1);
});

test('foreign preview blocks writes; lost write receipt only schedules readback', async () => {
  const foreign = fixture({ reply: result => ({ ...result, shortcutsVdf: 'E:/Wrong/shortcuts.vdf' }) });
  await foreign.run();
  assert.deepEqual(foreign.names(), ['steamCommitPreflight', 'planSteamShortcutLifetime']);
  const lost = fixture({ reply(result) { if (result.committed) throw new Error('lost reply'); return result; } });
  await lost.run();
  await lost.run();
  assert.equal(lost.names().filter(name => name === 'applySteamShortcutLifetime').length, 1);
  assert.equal(lost.notices[0][1], true);
  assert.equal(lost.refresh.length, 1);
  assert.equal(lost.sandbox.silentSteamReconcileRevision, 1);
});
