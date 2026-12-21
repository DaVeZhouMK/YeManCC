import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootFixtureChildEnvironment, createBootFileScratch, displayOwnerDirectory } from './boot_modes_fixture/harness.mjs';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const [destination = '--stdout-only', ...extra] = process.argv.slice(2);
assert.ok(!extra.length && (destination === '--stdout-only' || path.isAbsolute(destination)),
  'Pass --stdout-only or an empty absolute evidence directory inside the G: workspace');
const output = destination === '--stdout-only' ? null : displayOwnerDirectory(destination);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const main = fs.readFileSync(path.join(root, 'native/main.cpp'), 'utf8');
const policyHeader = path.join(root, 'native/mouse_mode_policy.h');
const policyHeaderSha256 = digest(fs.readFileSync(policyHeader));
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
  block('static std::shared_ptr<MouseAutoRulesState> mouseAutoRulesParse(', 'static void summonLoad() {'),
  block('static json mouseAutoRulesSnapshot(){', 'static json mousePolicyAdvance('),
  block('static void mousePolicyStart() {', '    ymccBackgroundUi::mouseFseChanged.store(desktopMouseFseChanged,'),
  block('    ipc_on("summon.syncShortcutRules", [](const json& a) -> json {', '    ipc_on("summon.set",'),
];
const ownerBodies = ['ymSettingsBootWriteMatches', 'mouseModeRequestExpired', 'mouseModeBootOwnerCheck', 'mouseModeAuthorizeBootIntent']
  .map(name => extract(main, name).code);
const backendBody = extract(main, 'mouseModeSetBackend').code;
const controlRequest = block('    const auto mouseControlRequest=', '    ipc_on("mouseMode.setPolicy",');
const backendRegistration = block('    ipc_on("mouseMode.setBackend",', '    ipc_on("mouseMode.releaseJoyxoff",');
const policyRegistration = block('    ipc_on("mouseMode.setPolicy",', '    ipc_on("mouseMode.history",');
const policyBodies = ['mousePolicySavedModeValid', 'mousePolicySaveMode', 'mousePolicySet', 'mousePolicySetDirect']
  .map(name => extract(main, name).code);
if (output) {
  fs.mkdirSync(output, { recursive: true });
  assert.deepEqual(fs.readdirSync(displayOwnerDirectory(output)), [], 'Use an empty fixture evidence directory');
}
const writeEvidence = (name, text) => {
  if (output) fs.writeFileSync(path.join(displayOwnerDirectory(output), name), text, { flag: 'wx' });
};
const source = path.join(root, 'tools/fixtures/desktop_mouse_profile_conflict.cpp');
const scratch = createBootFileScratch();
let report;
try {
  const generated = {
    'production.inc': bodies.slice(0, -2).join('\n'),
    'boot-owner.inc': ownerBodies.join('\n'),
    'boot-backend.inc': backendBody,
    'boot-policy.inc': policyBodies.join('\n'),
    'boot-backend-registration.inc': controlRequest + backendRegistration + policyRegistration,
    'startup-admission.inc': bodies.at(-2) + '}\n',
    'shortcut-registration.inc': bodies.at(-1),
  };
  for (const [name, text] of Object.entries(generated)) {
    fs.writeFileSync(path.join(scratch.root, name), text, { flag: 'wx' });
    writeEvidence(name, text);
  }
  const includes = [scratch.root, path.join(root, 'native'), path.join(root, 'deps/json')];
  const args = ['/nologo', '/std:c++20', '/utf-8', '/EHsc', '/W4', '/DNOMINMAX', '/MD',
    ...includes.flatMap(dir => ['/I', dir]), source, '/Fofixture.obj', '/Fefixture.exe'];
  const options = { cwd: scratch.root, encoding: 'utf8', env: bootFixtureChildEnvironment(scratch.root) };
  const result = spawnSync(process.env.CXX || 'cl.exe', args, options);
  const log = (result.stdout ?? '') + (result.stderr ?? '');
  writeEvidence('compile.log', log + (result.error ? String(result.error) + '\n' : ''));
  if (result.error) throw result.error;
  assert.equal(result.status, 0, log);
  const run = spawnSync(path.join(scratch.root, 'fixture.exe'), [], options);
  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.equal(digest(fs.readFileSync(policyHeader)), policyHeaderSha256, 'Mouse policy header changed during fixture');
  report = { ...JSON.parse(run.stdout), mainSha256: digest(main), policyHeaderSha256, productionBodySha256: bodies.map(digest), bootOwnerBodySha256: ownerBodies.map(digest) };
} finally {
  scratch.remove();
}
const receipt = JSON.stringify(report, null, 2);
writeEvidence('result.json', receipt + '\n');
if (!output) console.log(receipt);
console.log(`DESKTOP_MOUSE_PROFILE_NATIVE=${report.cases.length} CASES; MOUSE_RULES_POWER_NATIVE=${report.ruleCases.length} CASES; SHORTCUT_SETTINGS_SYNC_NATIVE=${report.shortcutCases.length} CASES; MOUSE_BOOT_PRESET_OWNER_NATIVE=${report.bootOwnerCases.length} CASES; MOUSE_BOOT_BACKEND_IPC_NATIVE=${report.bootBackendCases.length} CASES`);
console.log(`MOUSE_BOOT_POLICY_IPC_NATIVE=${report.bootPolicyCases.length} CASES`);
