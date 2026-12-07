import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = process.argv[2];
assert.ok(output && path.isAbsolute(output), 'Pass an absolute scratch output directory');
fs.mkdirSync(output, { recursive: true });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const main = fs.readFileSync(path.join(root, 'native/main.cpp'), 'utf8');
function block(start, after) {
  const first = main.indexOf(start), end = main.indexOf(after, first + start.length);
  assert.ok(first >= 0 && end > first && main.indexOf(start, first + 1) < 0, start);
  return main.slice(first, end);
}
const bodies = [
  block('static json ymSettingsReadUnlocked() {', '// A durable settings transaction'),
  block('static bool ymSettingsHasCompatibleWriteBase(const std::string& mainRaw, const json& recovered,', '// Inspect the prior backup'),
  block('static bool ymSettingsPatchSectionUnlocked(const char* section, const json& patch,', 'static json ymSettingsWriteFanBootPreference('),
  block('static bool desktopMouseStoredProfile(', 'static json mouseModeStateLocked() {'),
  block('static void mousePolicyStart() {', '    g_mousePolicy.start({[]{return mouseModeObserveForeground();}'),
  block('    ipc_on("summon.syncShortcutRules", [](const json& a) -> json {', '    ipc_on("summon.set",'),
];
fs.writeFileSync(path.join(output, 'production.inc'), bodies.slice(0, -2).join('\n'));
fs.writeFileSync(path.join(output, 'startup-admission.inc'), bodies.at(-2) + '}\n');
fs.writeFileSync(path.join(output, 'shortcut-registration.inc'), bodies.at(-1));
const source = path.join(root, 'tools/fixtures/desktop_mouse_profile_conflict.cpp');
const includes = [output, path.join(root, 'native'), path.join(root, 'deps/json')];
const args = ['/nologo', '/std:c++20', '/utf-8', '/EHsc', '/W4', '/DNOMINMAX', '/MD',
  ...includes.flatMap(dir => ['/I', dir]), source, '/Fofixture.obj', '/Fefixture.exe'];
const result = spawnSync(process.env.CXX || 'cl.exe', args, { cwd: output, encoding: 'utf8' });
fs.writeFileSync(path.join(output, 'compile.log'), (result.stdout || '') + (result.stderr || ''));
if (result.error) throw result.error;
assert.equal(result.status, 0, result.stdout + result.stderr);
const run = spawnSync(path.join(output, 'fixture.exe'), [], { cwd: output, encoding: 'utf8' });
if (run.error) throw run.error;
assert.equal(run.status, 0, run.stderr + run.stdout);
const report = { ...JSON.parse(run.stdout), mainSha256: digest(main), productionBodySha256: bodies.map(digest) };
fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`DESKTOP_MOUSE_PROFILE_NATIVE=${report.cases.length} CASES; SHORTCUT_SETTINGS_SYNC_NATIVE=${report.shortcutCases.length} CASES`);
