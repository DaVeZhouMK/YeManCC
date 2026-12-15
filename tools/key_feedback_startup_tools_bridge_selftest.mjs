// Exercise the actual bridge functions and PowerShell command with fake task cmdlets.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('yeman.ts', readFileSync(process.env.YMCC_STARTUP_TOOLS_BRIDGE_SOURCE || new URL('../src/bridge/yeman.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const names = ['taskShellAdmission', 'captureTaskBatchPower', 'deleteTask', 'toggleTask', 'withFirstTaskPower', 'deleteAllYemanTasks', 'restoreAllYemanTasks', 'openSearchFolder'];
if (source.statements.some(s => s.name?.text === 'bindScheduledTaskPower')) names.push('bindScheduledTaskPower');
const scopedTools = !process.env.YMCC_STARTUP_TOOLS_BRIDGE_SOURCE || source.statements.some(s => s.name?.text === 'executePowerScoped');
if (scopedTools) names.push('openStartupTaskTool', 'executePowerScoped');
const include = [...names, 'queueBootMirrorWrite','healBootMirror', 'setBootMirrorPreference', 'commitBootMirrorPreference', 'guardBootMirrorPower'].filter(name =>
  !['commitBootMirrorPreference','guardBootMirrorPower'].includes(name) || !process.env.YMCC_STARTUP_TOOLS_BRIDGE_SOURCE || source.statements.some(s => s.name?.text === name));
const declarations = source.statements.filter(s => ts.isVariableStatement(s) && s.declarationList.declarations.some(d =>
  ['bootMirrorWriteTail','bootMirrorPreferenceUnconfirmed'].includes(d.name.getText(source))));
assert.equal(declarations.length,2);
const functions = [...declarations.map(s => s.getText(source)), ...include.map(name => {
  const node = source.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert.ok(node, name);
  return node.getText(source).replace(/^export /, '');
})].join('\n');
const folder = '野蛮优化整合系统';
const fixedBindings = ['DESKTOP_MODE_BOOT_TASK', 'MEMORY_CLEANUP_BOOT_TASK', 'BOOT_RTSS_TASK', 'isRtssBootTaskName'];
const productionBinding = name => source.statements.find(s =>
  ts.isVariableStatement(s) ? s.declarationList.declarations.some(d => d.name.getText(source) === name) :
  ts.isFunctionDeclaration(s) && s.name?.text === name);
const fixedTaskSource = [...fixedBindings, 'systemLogonTaskKind'].map(name => {
  const node = productionBinding(name);
  if (!process.env.YMCC_STARTUP_TOOLS_BRIDGE_SOURCE) assert.ok(node, `production binding: ${name}`);
  return node?.getText(source).replace(/^export /, '') ?? '';
}).join('\n');
const taskLiteral = name => productionBinding(name)?.declarationList.declarations.find(d => d.name.getText(source) === name)?.initializer?.text;
const startupPower = readFileSync(new URL('../src/bridge/startupTaskPower.ts', import.meta.url), 'utf8')
  .replace(/^import .*$/m, '').replace(/^export /m, '');
const js = ts.transpileModule(`${fixedTaskSource}\n${functions}\n${startupPower}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const ready={known:true,generation:4,suspendSerial:7,observedNotificationSequence:11,publicationRevision:8,admissionRevision:1};
const admission={expectedPowerGeneration:4,expectedPowerSuspendSerial:7,expectedPowerNotificationSequence:11};
const scopedAdmission = revision => ({ ...admission, expectedPowerPublicationRevision: revision });
const tasks=[{name:'one',xml:'one.xml'},{name:'two',xml:'two.xml'}];
const controlCenter='野蛮控制中心-开机启动',controlCenterPath=`\\${folder}\\${controlCenter}`;
let response, calls = [], state=ready, native=ready, deleted=0, created=[], onDelete, onCreate, subscriber, releases=0, replaceExisting=true;
let savedBootControlCenter=false, failPreference=false, omitControlCenterTemplate=false;
let settingsGeneration=1, onTaskLookup, onPowerRead, onPreferenceRead, onToolDispatch;
const definitions = new Set();
const memoryTask = taskLiteral('MEMORY_CLEANUP_BOOT_TASK');
const energyTask = '节能-能源之星';
const fixedPath = name => `\\${folder}\\${name}`;
const pathsFor = name => name === controlCenter ? [controlCenterPath] :
  name === memoryTask || name === energyTask ? [fixedPath(name), name] : ['canonical','legacy'];
const ownerCalls = [];
let onDefinitionRead;
const ownerAbsent = async (owner, power) => {
  power.check();
  ownerCalls.push([owner, power.publicationRevision]);
  return 0; // The dedicated owner reports no matching task; never call the actual scheduler.
};
const shell = {
  async run(...args) {
    calls.push(args);
    if(args[0]==='schtasks') { ++deleted; definitions.delete(args[1][2]); onDelete?.(); return {exitCode:0,stdout:'',stderr:''}; }
    return response;
  },
  async execute(...args) { calls.push(args); return response; },
};
const ports={shell,TASK_FOLDER:folder,PC_DIR:'fixture',TASKS:tasks,BOOT_CONTROL_CENTER_TASK:controlCenter,
  SCHEME_DEPENDENT_TASKS:new Set(),taskPathCandidates:pathsFor,
  taskDefinedAtPath:async (path, power)=>{ power?.check(); onDefinitionRead?.(path); return definitions.has(path); },
  retireLegacyGamingTask:(_, power)=>ownerAbsent('legacy-xbox', power),
  queueRtssBootTaskWrite:async run=>run(), removeOwnedRtssBootTasks:power=>ownerAbsent('rtss', power),
  toggleBootRtss:async()=>{ throw new Error('unexpected RTSS toggle'); },
  readControlCenterSlots:async power=>{power.check();return [definitions.has(controlCenterPath),false];},
  readBootMirrorState:async power=>{power?.check();return definitions.has(controlCenterPath);},
  getSettingsGeneration:()=>settingsGeneration,assertSettingsGeneration:g=>{if(g!==settingsGeneration)throw Error('settings generation retired');},bootMirrorExists:async()=>definitions.has(controlCenterPath),
  readSettingsSection:async()=>{onPreferenceRead?.();return {bootControlCenter:savedBootControlCenter};},
  updateSettings:async (apply,_,{check})=>{check();if(failPreference)throw Error('fixture preference write rejected');const settings={startupDesired:{}};apply(settings);savedBootControlCenter=settings.startupDesired.bootControlCenter;},
  taskExists:async(name,power)=>{power?.check();onTaskLookup?.();return pathsFor(name).some(path=>definitions.has(path));},
  fs:{readDir:async()=>[...tasks.filter(t=>!omitControlCenterTemplate||t.name!==controlCenter).map(t=>({isFile:true,name:t.xml})),{isFile:true,name:'unlisted.xml'}]},
  createTask:async(name,scope,options)=>{options.check();assert.deepEqual(scope,[4,7,11]);assert.equal(!!options.replaceExisting,replaceExisting);created.push(name);if(name===controlCenter)definitions.add(controlCenterPath);onCreate?.();return true;},
  getSharedPowerLifecycle:()=>state,isSharedPowerLifecycleAdmitted:s=>s?.known===true,
  sharedPowerWriteScope:s=>s?.known?[s.generation,s.suspendSerial,s.observedNotificationSequence]:null,
  sharedPowerOperationKey:s=>s?.known?[s.generation,s.suspendSerial,s.observedNotificationSequence,s.admissionRevision].join(':'):undefined,
  beginSharedPowerLifecycleReadback:()=>()=>{},invoke:async (cmd, payload)=>{
    if (cmd==='shell.executeScoped') { calls.push([cmd,payload]); onToolDispatch?.(); return response; }
    assert.equal(cmd,'power.lifecycle');onPowerRead?.();return native;
  },
  onSharedPowerLifecycle(fn){subscriber=fn;fn();return()=>{subscriber=null;++releases;};},
};
const bridge = new Function(...Object.keys(ports), `${js}\nreturn { ${names.join(',')}, healBootMirror, setBootMirrorPreference };`)(...Object.values(ports));

if (process.argv.includes('--publication-only')) {
  const renewed = { ...ready, publicationRevision: 9 };
  replaceExisting = false;
  onTaskLookup = () => { state = native = renewed; };
  await assert.rejects(bridge.toggleTask('one', true), /任务操作已停止/);
  assert.deepEqual(created, [], 'old registration must not run after its lookup');
  onTaskLookup = undefined;
  onCreate = () => definitions.add('canonical');
  assert.equal(await bridge.toggleTask('one', true), true);
  assert.deepEqual(created, ['one']);
  definitions.add('legacy');
  onDelete = () => { state = native = { ...renewed, publicationRevision: 10 }; };
  await assert.rejects(bridge.deleteTask('one'), /任务操作已停止/);
  assert.deepEqual([...definitions], ['legacy'], 'first deletion settles, but the old batch cannot delete the second alias');
  assert.deepEqual(calls.at(-1)?.[4], scopedAdmission(9));
  onDelete = undefined;
  assert.equal(await bridge.deleteTask('one'), true);
  assert.deepEqual(calls.at(-1)?.[4], scopedAdmission(10));
  response = {exitCode:0,stdout:'["one","two"]'};
  onPowerRead = () => { state = native = { ...renewed, publicationRevision: 11 }; };
  const deletions = deleted;
  await assert.rejects(bridge.deleteAllYemanTasks(), /任务操作已停止/);
  assert.equal(deleted, deletions, 'readback cannot lend a new publication to a queued batch');
  onPowerRead = undefined;
  assert.equal(await bridge.deleteAllYemanTasks(), 2);
  assert.deepEqual(calls.at(-1)?.[4], scopedAdmission(11));
  replaceExisting = true;
  onCreate = () => { state = native = { ...renewed, publicationRevision: 12 }; };
  const registrations = created.length;
  await assert.rejects(bridge.restoreAllYemanTasks(), /任务操作已停止/);
  assert.deepEqual(created.slice(registrations), ['one'], 'retired restore must not continue to the next task');
  onCreate = undefined;
  assert.deepEqual(await bridge.restoreAllYemanTasks(), {imported:2,failed:[]});
  console.log('PASS scheduled task publication binding: old lookup/readback/receipts rejected, new intent admitted');
  process.exit(0);
}

if (process.argv.includes('--control-center-only')) {
  tasks.splice(0,tasks.length,{name:controlCenter,xml:'control-center.xml'});
  savedBootControlCenter=true;
  definitions.add(controlCenterPath);
  response={exitCode:0,stdout:JSON.stringify([controlCenter])};
  assert.equal(await bridge.deleteAllYemanTasks(),1);
  assert.equal(savedBootControlCenter,false,'bulk close must persist OFF, not leave ON for the next startup');
  await bridge.healBootMirror(new AbortController().signal);
  assert.equal(definitions.has(controlCenterPath),false);
  assert.equal(created.length,0);
  assert.deepEqual(await bridge.restoreAllYemanTasks(),{imported:1,failed:[]});
  assert.equal(savedBootControlCenter,true,'explicit bulk restore must persist ON');
  definitions.delete(controlCenterPath);
  response={exitCode:0,stdout:'[]'};
  assert.equal(await bridge.deleteAllYemanTasks(),0);
  assert.equal(savedBootControlCenter,false,'bulk close must retire ON even when the task is absent');
  savedBootControlCenter=true; definitions.add(controlCenterPath);
  response={exitCode:0,stdout:JSON.stringify([controlCenter])};
  failPreference=true;
  await assert.rejects(bridge.deleteAllYemanTasks(),/偏好未能保存/);
  await bridge.healBootMirror(new AbortController().signal);
  assert.equal(definitions.has(controlCenterPath),false,'unconfirmed bulk close must not be healed from stale ON');
  assert.deepEqual(await bridge.restoreAllYemanTasks(),{imported:0,failed:[controlCenter]},'unconfirmed restore is not counted as successful');
  failPreference=false;
  savedBootControlCenter=false;
  definitions.delete(controlCenterPath);
  tasks.push({name:'one',xml:'one.xml'});
  omitControlCenterTemplate=true;
  const beforeMissingTemplate=created.length;
  assert.deepEqual(await bridge.restoreAllYemanTasks(),{imported:1,failed:[controlCenter]},
    'missing control-center template must be reported without blocking other restores');
  assert.deepEqual(created.slice(beforeMissingTemplate),['one']);
  assert.equal(savedBootControlCenter,false,'missing template must not write ON');
  assert.equal(definitions.has(controlCenterPath),false);
  omitControlCenterTemplate=false;
  replaceExisting=false;
  assert.equal(await bridge.setBootMirrorPreference(true),true);
  definitions.delete(controlCenterPath);
  onPreferenceRead=()=>{++settingsGeneration;};
  const beforeRetiredHeal=created.length;
  await assert.rejects(bridge.healBootMirror(new AbortController().signal), /settings generation retired/);
  assert.equal(created.length,beforeRetiredHeal,'healing cannot create from a retired configuration read');
  let preferenceReads=0;
  onPreferenceRead=()=>{if(++preferenceReads===1)state=native={...ready,publicationRevision:9};};
  await bridge.healBootMirror(new AbortController().signal);
  assert.equal(preferenceReads,2,'startup heal must read under the successor Ready');
  assert.deepEqual(created.slice(beforeRetiredHeal),[controlCenter]);
  definitions.delete(controlCenterPath);
  onPreferenceRead=undefined;
  const beforeSubmittedHeal=created.length;
  onCreate=()=>{state=native={...ready,publicationRevision:10};};
  await assert.rejects(bridge.healBootMirror(new AbortController().signal), /任务操作已停止/);
  assert.deepEqual(created.slice(beforeSubmittedHeal),[controlCenter],'startup heal cannot replay a submitted registration');
  definitions.delete(controlCenterPath);
  onCreate=undefined;
  state=native=ready;
  const beforeRetiredToggle=created.length;
  onTaskLookup=()=>{++settingsGeneration;};
  await assert.rejects(bridge.setBootMirrorPreference(true), /settings generation retired/);
  assert.equal(created.length,beforeRetiredToggle,'single enable cannot create after its lookup retires the generation');
  onTaskLookup=undefined;
  assert.equal(await bridge.setBootMirrorPreference(true),true);
  onPowerRead=()=>{++settingsGeneration;};
  const beforeRetiredDelete=deleted;
  await assert.rejects(bridge.deleteAllYemanTasks(), /settings generation retired/);
  assert.equal(deleted,beforeRetiredDelete,'bulk close cannot delete after its power readback retires the generation');
  assert.equal(definitions.has(controlCenterPath),true);
  assert.equal(savedBootControlCenter,true);
  onPowerRead=undefined;
  assert.equal(await bridge.setBootMirrorPreference(false),false);
  assert.equal(savedBootControlCenter,false);
  console.log('PASS control-center bulk close, restore, missing task, preference-write failures, and missing restore template');
  console.log('PASS settings generation retirement prevents healing, single enable and bulk close from changing the task');
  process.exit(0);
}

const launchTargets = [['openSearchFolder', 'explorer.exe', ['C:\\SOFT\\精简掉的系统文件\\SearchHost']]];
if (scopedTools) launchTargets.push(['openStartupTaskTool', 'C:\\SOFT\\开机启动-计划任务.exe', []]);
for (const [name, program, args] of launchTargets) {
  const wire = scopedTools ? ['shell.executeScoped', {program,args,powerScope:[4,7,11],powerPublicationRevision:8}] : [program,args];
  let readbacks = 0;
  onPowerRead = () => { ++readbacks; };
  for (const accepted of [false, true]) {
    response = accepted;
    assert.equal(await bridge[name](), accepted);
    assert.deepEqual(calls.splice(0), [wire]);
  }
  if (scopedTools) {
    assert.equal(readbacks, 1, 'only accepted dispatch requires confirmation');
    state = {...ready,known:false};
    await assert.rejects(bridge[name](), /任务操作已停止/);
    state = {...ready,publicationRevision:undefined};
    await assert.rejects(bridge[name](), /未提交启动请求/);
    assert.deepEqual(calls.splice(0), []);
    state = ready;
    onToolDispatch = () => { state = {...ready,admissionRevision:2}; };
    await assert.rejects(bridge[name](), /任务操作已停止/);
    assert.deepEqual(calls.splice(0), [wire], 'late completion must not dispatch again');
    assert.equal(readbacks, 1);
    state = ready;
    onToolDispatch = undefined;
    onPowerRead = () => { state = {...ready,admissionRevision:2}; };
    await assert.rejects(bridge[name](), /任务操作已停止/);
    assert.deepEqual(calls.splice(0), [wire], 'retirement during confirmation must not dispatch again');
    state = ready;
  }
  onPowerRead = undefined;
}
const acceptCount = async (stdout, count) => {
  response = { exitCode: 0, stdout, stderr: '' };
  assert.equal(await bridge.deleteAllYemanTasks(), count);
};
await acceptCount('[]\r\n', 0);
await acceptCount('["one","中文","ONE"]\r\n', 2);
const [program, args] = calls[0];
const listWire = [program, args, 10000, undefined, scopedAdmission(8)];
assert.equal(program, 'powershell.exe');
assert.deepEqual(args.slice(0, -1), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command']);
assert.deepEqual(calls.splice(0), [listWire, listWire, ...['one','中文'].map(name=>['schtasks',['/Delete','/TN',`\\${folder}\\${name}`,'/F'],10000,undefined,scopedAdmission(8)])]);
for (const stdout of ['', '-1', '2\n3', '["*"]', '["../foo"]', '[""]', '[17]']) {
  response = { exitCode: 0, stdout, stderr: '' };
  await assert.rejects(bridge.deleteAllYemanTasks(), /未确认任务清单/);
  assert.deepEqual(calls.splice(0), [listWire]);
}
response = { exitCode: 1, stdout: '2', stderr: 'delete-failed' };
await assert.rejects(bridge.deleteAllYemanTasks(), /delete-failed/);
assert.deepEqual(calls.splice(0), [listWire]);

response={exitCode:0,stdout:'["one","two"]'};
native={...ready,known:false};deleted=0;
await assert.rejects(bridge.deleteAllYemanTasks(), /任务操作已停止/);assert.equal(deleted,0);
native=ready;onDelete=()=>{state={...ready,admissionRevision:2};};
await assert.rejects(bridge.deleteAllYemanTasks(), /任务操作已停止/);assert.equal(deleted,1);
state=ready;onDelete=undefined;
assert.deepEqual(await bridge.restoreAllYemanTasks(),{imported:2,failed:[]});assert.deepEqual(created.splice(0),['one','two']);
onCreate=()=>{state={...ready,admissionRevision:2};};
await assert.rejects(bridge.restoreAllYemanTasks(), /任务操作已停止/);assert.deepEqual(created,['one']);
state=ready; replaceExisting=false; onCreate=()=>definitions.add('canonical');
assert.equal(await bridge.toggleTask('one',true),true);
definitions.add('legacy'); deleted=0;
onDelete=()=>{state={...ready,admissionRevision:2};};
await assert.rejects(bridge.toggleTask('one',false),/任务操作已停止/);
assert.equal(deleted,1);assert.deepEqual([...definitions],['legacy']);
state=ready;onDelete=undefined;
assert.equal(await bridge.toggleTask('one',false),false);assert.equal(definitions.size,0);
state={known:false};const cold=new AbortController();let starts=0;
const waiting=bridge.withFirstTaskPower(cold.signal,async power=>{power.check();++starts;});
assert(subscriber);state=ready;subscriber();await waiting;assert.equal(starts,1);assert.equal(releases,1);
state={known:false};const abort=new AbortController();const waitingAbort=bridge.withFirstTaskPower(abort.signal,async()=>{++starts;});
abort.abort();await waitingAbort;assert.equal(starts,1);assert.equal(releases,2);
state={...ready,publicationRevision:undefined};
let admittedRevision;
const startupWait=bridge.withFirstTaskPower(new AbortController().signal,async power=>{
  admittedRevision=power.publicationRevision;
},true);
await Promise.resolve();assert.equal(admittedRevision,undefined);assert(subscriber);
state=ready;subscriber();await startupWait;
assert.equal(admittedRevision,ready.publicationRevision);assert.equal(releases,3);
state=ready;let handedOff=false;
const retiredAtDelivery=bridge.withFirstTaskPower(new AbortController().signal,async power=>{
  handedOff=true;assert.throws(()=>power.check(),/任务操作已停止/);
},true);
state={...ready,admissionRevision:2};await retiredAtDelivery;assert(handedOff);assert.equal(releases,4);

const createSource = source.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === 'createTask');
assert.ok(createSource);
const createJs = ts.transpileModule(`${fixedTaskSource}\n${createSource.getText(source).replace(/^export /, '')}`,  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const createCalls = [];
let onCreateReadback;
const createPorts = {
  PC_DIR: 'fixture', BOOT_CONTROL_CENTER_TASK: controlCenter, getTaskDef: () => tasks[0], join: (...parts) => parts.join('/'),
  fs: { async exists() { return true; } }, taskPath: name => `\\${folder}\\${name}`,
  taskShellAdmission: bridge.taskShellAdmission, taskExistsAtPath: async () => { onCreateReadback?.(); return true; },
  shell: { async run(...args) { createCalls.push(args); return { exitCode: 0 }; } },
};
const createTask = new Function(...Object.keys(createPorts), `${createJs}\nreturn createTask;`)(...Object.values(createPorts));
await assert.rejects(createTask('one'), /缺少原电源许可/);
await assert.rejects(createTask('one', [4,7,11], { check() { throw Error('power retired'); } }), /power retired/);
assert.deepEqual(createCalls, []);
assert.equal(await createTask('one', [4,7,11]), true);
assert.equal(await createTask('one', [4,7,11], { check() {}, replaceExisting: true }), true);
const wire = ['/Create','/TN',`\\${folder}\\one`,'/XML','fixture/one.xml'];
assert.deepEqual(createCalls, [
  ['schtasks',wire,10000,undefined,admission],
  ['schtasks',[...wire,'/F'],10000,undefined,admission],
]);
state = native = ready;
const originalCreate = bridge.bindScheduledTaskPower(bridge.captureTaskBatchPower());
onCreateReadback = () => { state = native = {...ready, publicationRevision:9}; };
await assert.rejects(createTask('one', originalCreate.powerScope, originalCreate), /任务操作已停止/);
assert.equal(createCalls.length, 3, 'a retired readback must not repeat the already-submitted creation');
assert.deepEqual(createCalls.at(-1), ['schtasks',wire,10000,undefined,scopedAdmission(8)]);
onCreateReadback = undefined;
const newCreate = bridge.bindScheduledTaskPower(bridge.captureTaskBatchPower());
assert.equal(await createTask('one', newCreate.powerScope, newCreate), true);
assert.deepEqual(createCalls.at(-1), ['schtasks',wire,10000,undefined,scopedAdmission(9)]);
if (memoryTask) {
  state = native = ready;
  const rtss = taskLiteral('BOOT_RTSS_TASK');
  const memoryPath = fixedPath(memoryTask), energyPath = fixedPath(energyTask);
  definitions.add(memoryPath);
  definitions.add(energyPath);
  ownerCalls.length = 0;
  calls.length = 0;
  const checkedPaths = [];
  onDefinitionRead = path => checkedPaths.push(path);
  await acceptCount(JSON.stringify([memoryTask, energyTask, rtss, 'Xbox大屏游戏模式']), 2);
  assert.deepEqual(calls.splice(0), [listWire, ...[memoryPath, energyPath].map(path =>
    ['schtasks', ['/Delete','/TN',path,'/F'], 10000, undefined, scopedAdmission(8)])]);
  assert.deepEqual(ownerCalls, [['legacy-xbox',8],['rtss',8]], 'dedicated targets must not use generic deletion');
  assert.deepEqual(checkedPaths, [memoryPath,memoryPath,memoryTask,memoryPath,memoryTask,
    energyPath,energyPath,energyTask,energyPath,energyTask,controlCenterPath,controlCenterPath],
    'fixed definitions must be rechecked before deletion and read back; boot-mirror OFF also settles');
  definitions.add(memoryPath);
  let memoryReads = 0;
  onDefinitionRead = path => {
    if (path === memoryPath && ++memoryReads === 2) throw Error('fixture definition changed to foreign');
  };
  response = {exitCode:0, stdout:JSON.stringify([memoryTask])};
  await assert.rejects(bridge.deleteAllYemanTasks(), /fixture definition changed to foreign/);
  assert.deepEqual(calls.splice(0), [listWire]);
  assert.equal(definitions.has(memoryPath), true);
  onDefinitionRead = undefined;
  console.log('PASS fixed login task port: exact deletion wires, dedicated owner routing, foreign recheck');
}
if (process.argv.includes('--bridge-only')) {
  console.log('PASS startup tool bridge: scoped registration, deletion and restore, revocation, first admission and cancellation');
  if (scopedTools) console.log('PASS both scoped launch targets: exact scope and revision, no dispatch without permission, no stale receipt or replay');
  process.exit(0);
}

const fixture = `
function Get-ScheduledTask {
  [CmdletBinding()]param([string]$TaskPath)
  if ($TaskPath -cne $env:YMCC_TEST_TASK_PATH) { throw 'wrong-path' }
  if ($env:YMCC_TEST_CASE -eq 'empty') {
    throw [System.Management.Automation.ErrorRecord]::new([Exception]::new('no matching tasks'), 'CmdletizationQuery_NotFound_TaskPath,Get-ScheduledTask', 'ObjectNotFound', $TaskPath)
  }
  if ($env:YMCC_TEST_CASE -eq 'query-failed') { Write-Error 'fixture-query-failed'; return }
  [pscustomobject]@{ TaskPath=$TaskPath; TaskName='one' }
  [pscustomobject]@{ TaskPath=$TaskPath; TaskName=('' + [char]0x4e2d + [char]0x6587) }
  [pscustomobject]@{ TaskPath='\external\'; TaskName='must-not-return' }
}
function Unregister-ScheduledTask { throw 'listing must not delete' }
try { & ([ScriptBlock]::Create($env:YMCC_TEST_COMMAND)); exit 0 }
catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
`;
for (const [mode, code, stdout, error] of [
  ['success', 0, '["one","\\u4e2d\\u6587"]', ''], ['empty', 0, '[]', ''],
  ['query-failed', 1, '', 'fixture-query-failed'],
]) {
  const result = spawnSync(program, ['-NoProfile', '-NonInteractive', '-Command', fixture], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
    env: { ...process.env, YMCC_TEST_CASE: mode, YMCC_TEST_COMMAND: args.at(-1), YMCC_TEST_TASK_PATH: `\\${folder}\\` },
  });
  assert.ifError(result.error);
  assert.equal(result.status, code, result.stderr);
  assert.equal(result.stdout.trim(), stdout, mode);
  if (error) assert.ok(result.stderr.includes(error), result.stderr);
}
console.log('PASS startup tool bridge: scoped deletion and restore, revocation, and exact read-only task listing');
