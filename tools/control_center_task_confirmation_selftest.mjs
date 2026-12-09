import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('yeman.ts', readFileSync(new URL('../src/bridge/yeman.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const functions = ['taskDefinedAtPath', 'taskExistsAtPath', 'taskExists', 'deleteTask', 'toggleTask',
  'bindScheduledTaskPower', 'guardBootMirrorPower', 'commitBootMirrorPreference', 'setBootMirrorPreference',
  'systemLogonTaskKind', 'readOwnedSystemLogonSlots', 'readScheduledTaskState', 'readControlCenterSlots', 'readBootMirrorState'];
const code = functions.map(name => {
  const node = source.statements.find(x => ts.isFunctionDeclaration(x) && x.name?.text === name);
  assert.ok(node, name);
  return node.getText(source).replace(/^export /, '');
}).join('\n');
const sourceError=source.statements.find(node=>ts.isVariableStatement(node)&&
  node.declarationList.declarations.some(d=>d.name.getText(source)==='unconfirmedControlCenter'));
assert(sourceError);
const BOOT_CONTROL_CENTER_TASK = 'control-center';
const DESKTOP_MODE_BOOT_TASK = 'desktop-mode';
const canonical = `test-folder\\${BOOT_CONTROL_CENTER_TASK}`;
const legacy = BOOT_CONTROL_CENTER_TASK;
const desktopPaths = [`test-folder\\${DESKTOP_MODE_BOOT_TASK}`, DESKTOP_MODE_BOOT_TASK];
const state = new Set([canonical]);
const logonDisabled = new Set();
let fail, writes = 0, deletes = 0, submitted;
let revision = 11, beforeNativeSettings, publicationAfterDelete;
const settingsAdmissions = [];
const ports = {
  BOOT_CONTROL_CENTER_TASK, DESKTOP_MODE_BOOT_TASK, MEMORY_CLEANUP_BOOT_TASK:'memory-cleanup', taskPathCandidates: name => [`test-folder\\${name}`, name],
  isRtssBootTaskName: () => false,
  getSharedPowerLifecycle: () => ({known:true,publicationRevision:revision}),
  sharedPowerWriteScope:()=>[1,1,1],
  invoke: async (command, args) => {
    assert.deepEqual(args.powerScope,[1,1,1]);
    assert.equal(args.powerPublicationRevision,revision);
    if(fail==='transport')throw Error('fixture transport');
    const unknown=fail==='denied'||fail==='malformed'||(fail==='after-delete'&&deletes>0);
    if(command==='bootTask.controlCenterPresent')return {
      canonical:unknown?null:state.has(canonical),root:unknown?null:state.has(legacy),
      canonicalLogonEnabled:unknown?null:state.has(canonical)&&!logonDisabled.has(canonical),
      rootLogonEnabled:unknown?null:state.has(legacy)&&!logonDisabled.has(legacy),
    };
    assert.equal(command,'bootTask.systemLogonState');assert.equal(args.task,'desktop');
    const slot=path=>({definition:unknown?'unknown':state.has(path)?'legacy':'missing',taskEnabled:false,triggerEnabled:false});
    return {canonical:slot(desktopPaths[0]),root:slot(desktopPaths[1])};
  },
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
    assert.fail('Task status must use the Native IPC, not a Shell fallback');
  } },
};
const desktop = ts.createSourceFile('desktopModeStartup.ts', readFileSync(new URL('../src/bridge/desktopModeStartup.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const desktopCode = desktop.statements.filter(node => !ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)).map(node => node.getText(desktop).replace(/^export /, '')).join('\n');
const js = ts.transpileModule(`let bootMirrorPreferenceUnconfirmed = false;\n${sourceError.getText(source)}\n${code}\n${desktopCode}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const bridge = new Function(...Object.keys(ports), 'window', `${js}\nreturn { setBootMirrorPreference, setDesktopModeStartup, readBootMirrorState };`)(...Object.values(ports), undefined);
const unknown = /无法确认控制中心开机任务状态|fixture transport/;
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
  await assert.rejects(bridge.setDesktopModeStartup(false), /无法确认登录任务定义|fixture transport/);
  assert.equal(deletes, 0);
  assert.equal(writes, 0);
  assert.ok(state.has(desktopPaths[0]));
}
fail = 'after-delete';
await assert.rejects(bridge.setDesktopModeStartup(false), /无法确认登录任务定义|fixture transport/);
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

for (const path of [canonical, legacy]) {
  state.add(path);
  logonDisabled.add(path);
  const before = { writes, deletes };
  assert.equal(await bridge.readBootMirrorState(),false);
  await assert.rejects(bridge.setBootMirrorPreference(true),/登录触发未启用/);
  assert.deepEqual({ writes, deletes },before);
  assert.equal(state.has(path),true);
  assert.equal(await bridge.setBootMirrorPreference(false),false);
  assert.equal(state.has(path),false);
  logonDisabled.delete(path);
}
state.add(canonical);
assert.equal(await bridge.setBootMirrorPreference(true),true);
assert.deepEqual(submitted,{bootControlCenter:true});

console.log('PASS startup task confirmation: disabled canonical and legacy, active ON, and prior bridge scenarios');
