import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('yeman.ts', readFileSync(new URL('../src/bridge/yeman.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const functions = ['readExactTaskDefinition', 'taskDefinedAtPath', 'taskExistsAtPath', 'taskExists', 'deleteTask', 'toggleTask',
  'bindScheduledTaskPower', 'guardBootMirrorPower', 'commitBootMirrorPreference', 'setBootMirrorPreference'];
const code = functions.map(name => {
  const node = source.statements.find(x => ts.isFunctionDeclaration(x) && x.name?.text === name);
  assert.ok(node, name);
  return node.getText(source).replace(/^export /, '');
}).join('\n');
const BOOT_CONTROL_CENTER_TASK = 'control-center';
const DESKTOP_MODE_BOOT_TASK = 'desktop-mode';
const canonical = `test-folder\\${BOOT_CONTROL_CENTER_TASK}`;
const legacy = BOOT_CONTROL_CENTER_TASK;
const desktopPaths = [`test-folder\\${DESKTOP_MODE_BOOT_TASK}`, DESKTOP_MODE_BOOT_TASK];
const state = new Set([canonical]);
let fail, queryCommand, writes = 0, deletes = 0, submitted;
let revision = 11, beforeNativeSettings, publicationAfterDelete;
const settingsAdmissions = [];
const ports = {
  BOOT_CONTROL_CENTER_TASK, DESKTOP_MODE_BOOT_TASK, taskPathCandidates: name => [`test-folder\\${name}`, name],
  isRtssBootTaskName: () => false,
  getSharedPowerLifecycle: () => ({publicationRevision:revision}),
  taskShellAdmission: (scope,pub) => ({scope,pub}),
  captureTaskBatchPower: () => ({ check() {}, async confirm() {}, powerScope: [1, 1, 1], publicationRevision:revision }),
  queueBootMirrorWrite: run => run(), getSettingsGeneration: () => 1, assertSettingsGeneration: g => assert.equal(g, 1),
  loadSettings: async () => ({ startupDesired: {} }), getSettingsRecoveryState: () => ({status:'ready',persisted:true}),
  updateSettings: async (apply,_options,scoped) => {
    const settings = { startupDesired: {} };
    scoped.check(); apply(settings); await scoped.confirm();
    settingsAdmissions.push([scoped.powerScope,scoped.powerPublicationRevision]);
    beforeNativeSettings?.();
    if(scoped.powerPublicationRevision!==revision) throw Error('native rejected stale publication');
    ++writes; submitted = settings.startupDesired;
  },
  fs: { exists() { assert.fail('file fallback must not decide task absence'); } },
  shell: { async run(program, argv, _timeout, _options, admission) {
    if (program === 'schtasks') {
      assert.equal(argv[0], '/Delete');
      assert.deepEqual(admission, {scope:[1,1,1],pub:revision});
      ++deletes; state.delete(argv[2]);
      publicationAfterDelete?.();
      return { exitCode: 0, stdout: '' };
    }
    assert.equal(program, 'powershell.exe');
    queryCommand = argv.at(-1);
    if (fail === 'transport') throw Error('transport');
    if (fail === 'denied' || (fail === 'after-delete' && deletes > 0)) return { exitCode: 1, stdout: 'false' };
    if (fail === 'malformed') return { exitCode: 0, stdout: '[]' };
    const name = queryCommand.includes("$n='desktop-mode'") ? DESKTOP_MODE_BOOT_TASK : BOOT_CONTROL_CENTER_TASK;
    const path = queryCommand.startsWith("$p='\\test-folder\\'") ? `test-folder\\${name}` : name;
    return { exitCode: 0, stdout: String(state.has(path)) };
  } },
};
const desktop = ts.createSourceFile('desktopModeStartup.ts', readFileSync(new URL('../src/bridge/desktopModeStartup.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const desktopCode = desktop.statements.filter(node => !ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)).map(node => node.getText(desktop).replace(/^export /, '')).join('\n');
const js = ts.transpileModule(`let bootMirrorPreferenceUnconfirmed = false;\n${code}\n${desktopCode}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const bridge = new Function(...Object.keys(ports), 'window', `${js}\nreturn { readExactTaskDefinition, setBootMirrorPreference, setDesktopModeStartup };`)(...Object.values(ports), undefined);
const unknown = /无法确认控制中心开机任务状态/;
for (fail of ['transport', 'denied', 'malformed']) {
  await assert.rejects(bridge.setBootMirrorPreference(false), unknown);
  assert.equal(deletes, 0);
  assert.equal(writes, 0);
  assert.ok(state.has(canonical));
}
fail = 'after-delete';
await assert.rejects(bridge.setBootMirrorPreference(false), unknown);
assert.equal(deletes, 1);
assert.equal(writes, 0);
fail = undefined;
state.add(legacy);
assert.equal(await bridge.setBootMirrorPreference(false), false);
assert.equal(deletes, 2);
assert.equal(writes, 1);
assert.equal(state.size, 0);
assert.equal(await bridge.setBootMirrorPreference(false), false);
assert.equal(deletes, 2);
assert.equal(writes, 2);
assert.deepEqual(submitted, {bootControlCenter:false});

deletes = writes = 0;
state.add(desktopPaths[0]);
for (fail of ['transport', 'denied', 'malformed']) {
  await assert.rejects(bridge.setDesktopModeStartup(false), /无法确认桌面模式开机任务状态/);
  assert.equal(deletes, 0);
  assert.equal(writes, 0);
  assert.ok(state.has(desktopPaths[0]));
}
fail = 'after-delete';
await assert.rejects(bridge.setDesktopModeStartup(false), /无法确认桌面模式开机任务状态/);
assert.equal(deletes, 1);
assert.equal(writes, 0);
fail = undefined;
state.add(desktopPaths[1]);
await bridge.setDesktopModeStartup(false);
assert.equal(deletes, 2);
assert.equal(writes, 1);
assert.deepEqual(submitted, {desktopModeOnBoot:false});
assert.equal(state.size, 0);
await bridge.setDesktopModeStartup(false);
assert.equal(deletes, 2);
assert.equal(writes, 2);

assert.deepEqual(settingsAdmissions, Array.from({length:4},()=>[[1,1,1],11]));
// Same generation/serial/sequence but a new publication after the OS commit.
state.add(desktopPaths[0]);
publicationAfterDelete=()=>{revision++;};
const beforeRetired={deletes,writes};
await assert.rejects(bridge.setDesktopModeStartup(false),/电源状态已变化/);
publicationAfterDelete=undefined;
assert.equal(state.has(desktopPaths[0]), false);
assert.equal(deletes, beforeRetired.deletes+1);
assert.equal(writes, beforeRetired.writes);
// A mutation which reached the native document writer with its original
// stamp must not sneak through when the publication changes after readback.
for(const [path,run] of [[canonical,()=>bridge.setBootMirrorPreference(false)],
  [desktopPaths[0],()=>bridge.setDesktopModeStartup(false)]]) {
    state.add(path);
    const oldRev=revision,prevWrites=writes,prevDeletes=deletes;
    beforeNativeSettings=()=>{revision++;};
    await assert.rejects(run(),/native rejected stale publication/);
    beforeNativeSettings=undefined;
    assert.deepEqual(settingsAdmissions.at(-1),[[1,1,1],oldRev]);
    assert.equal(state.has(path),false);
    assert.equal(writes,prevWrites);
    assert.equal(deletes,prevDeletes+1);
}

assert.equal(await bridge.readExactTaskDefinition(canonical, '控制中心'), false);
const canonicalCommand = queryCommand;
assert.equal(await bridge.readExactTaskDefinition(legacy, '控制中心'), false);
const legacyCommand = queryCommand;
for (const [taskPath, command] of [['\\test-folder\\', canonicalCommand], ['\\', legacyCommand]]) {
  for (const [fixture, expected] of [['present', 'true'], ['other-folder', 'false'], ['other-name', 'false'], ['empty', 'false'], ['denied', null]]) {
    const harness = `
function Get-ScheduledTask {
  [CmdletBinding()]param([string]$TaskPath)
  if($TaskPath -cne $env:TEST_TASK_PATH){throw 'wrong task path'}
  if($env:TEST_CASE -eq 'denied'){Write-Error 'fixture access denied'; return}
  if($env:TEST_CASE -eq 'empty'){
    throw [System.Management.Automation.ErrorRecord]::new([Exception]::new('no matching tasks'), 'CmdletizationQuery_NotFound_TaskPath,Get-ScheduledTask', 'ObjectNotFound', $TaskPath)
  }
  [pscustomobject]@{TaskPath=if($env:TEST_CASE -eq 'other-folder'){'\\external\\'}else{$TaskPath};TaskName=if($env:TEST_CASE -eq 'other-name'){'different'}else{'control-center'}}
}
try { & ([scriptblock]::Create($env:TEST_COMMAND)); exit 0 } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(harness, 'utf16le').toString('base64')], {
      encoding: 'utf8', timeout: 15_000, env: { ...process.env, TEST_TASK_PATH: taskPath, TEST_CASE: fixture, TEST_COMMAND: command },
    });
    assert.equal(result.status, expected === null ? 1 : 0, result.stderr);
    if (expected !== null) assert.equal(result.stdout.trim(), expected);
    else assert.match(result.stderr, /fixture access denied/);
  }
}
console.log('PASS startup task confirmation: 15 bridge scenarios, 10 scheduler command scenarios');
