// Exercise the actual bridge functions and PowerShell command with fake task cmdlets.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('yeman.ts', readFileSync(new URL('../src/bridge/yeman.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const names = ['deleteAllYemanTasks', 'openSearchFolder'];
const functions = names.map(name => {
  const node = source.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert.ok(node, name);
  return node.getText(source).replace(/^export /, '');
}).join('\n');
const folder = '野蛮优化整合系统';
const js = ts.transpileModule(functions, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
let response, calls = [];
const shell = {
  async run(...args) { calls.push(args); return response; },
  async execute(...args) { calls.push(args); return response; },
};
const bridge = new Function('shell', 'TASK_FOLDER', `${js}\nreturn { ${names.join(',')} };`)(shell, folder);

for (const accepted of [true, false]) {
  response = accepted;
  assert.equal(await bridge.openSearchFolder(), accepted);
  assert.deepEqual(calls.splice(0), [['explorer.exe', ['C:\\SOFT\\精简掉的系统文件\\SearchHost']]]);
}
const acceptCount = async (stdout, count) => {
  response = { exitCode: 0, stdout, stderr: '' };
  assert.equal(await bridge.deleteAllYemanTasks(), count);
};
await acceptCount('0\r\n', 0);
await acceptCount('2\r\n', 2);
const [program, args] = calls[0];
assert.equal(program, 'powershell.exe');
assert.deepEqual(args.slice(0, -1), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command']);
assert.deepEqual(calls.splice(0), [[program, args], [program, args]]);
for (const stdout of ['', '-1', '2\n3', '2warning', '9007199254740992']) {
  response = { exitCode: 0, stdout, stderr: '' };
  await assert.rejects(bridge.deleteAllYemanTasks(), /未确认删除任务数/);
  assert.deepEqual(calls.splice(0), [[program, args]]);
}
response = { exitCode: 1, stdout: '2', stderr: 'delete-failed' };
await assert.rejects(bridge.deleteAllYemanTasks(), /delete-failed/);
assert.deepEqual(calls.splice(0), [[program, args]]);

const fixture = `
$script:removed = 0
function Get-ScheduledTask {
  [CmdletBinding()]param([string]$TaskPath)
  if ($TaskPath -cne $env:YMCC_TEST_TASK_PATH) { throw 'wrong-path' }
  if ($env:YMCC_TEST_CASE -eq 'empty') {
    throw [System.Management.Automation.ErrorRecord]::new([Exception]::new('no matching tasks'), 'CmdletizationQuery_NotFound_TaskPath,Get-ScheduledTask', 'ObjectNotFound', $TaskPath)
  }
  if ($env:YMCC_TEST_CASE -eq 'query-failed') { Write-Error 'fixture-query-failed'; return }
  [pscustomobject]@{ TaskPath=$TaskPath; TaskName='one' }
  [pscustomobject]@{ TaskPath=$TaskPath; TaskName='two' }
}
function Unregister-ScheduledTask {
  [CmdletBinding(SupportsShouldProcess)]param([Parameter(ValueFromPipeline)]$Task)
  process {
    if ($Task.TaskPath -cne $env:YMCC_TEST_TASK_PATH) { throw 'wrong-delete-path' }
    $script:removed++
    if ($env:YMCC_TEST_CASE -eq 'delete-failed' -and $script:removed -eq 2) { Write-Error 'fixture-delete-failed' }
  }
}
try { & ([ScriptBlock]::Create($env:YMCC_TEST_COMMAND)); exit 0 }
catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
finally { [Console]::Error.WriteLine("removed=$script:removed") }
`;
for (const [mode, code, stdout, removed, error] of [
  ['success', 0, '2', 2, ''], ['empty', 0, '0', 0, ''],
  ['query-failed', 1, '', 0, 'fixture-query-failed'], ['delete-failed', 1, '', 2, 'fixture-delete-failed'],
]) {
  const result = spawnSync(program, ['-NoProfile', '-NonInteractive', '-Command', fixture], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
    env: { ...process.env, YMCC_TEST_CASE: mode, YMCC_TEST_COMMAND: args.at(-1), YMCC_TEST_TASK_PATH: `\\${folder}\\` },
  });
  assert.ifError(result.error);
  assert.equal(result.status, code, result.stderr);
  assert.equal(result.stdout.trim(), stdout, mode);
  assert.match(result.stderr, new RegExp(`removed=${removed}(?:\\r?\\n|$)`));
  if (error) assert.ok(result.stderr.includes(error), result.stderr);
}
console.log('PASS startup tool bridge: two shell receipts, eight count/exit receipts and four PowerShell task paths');
