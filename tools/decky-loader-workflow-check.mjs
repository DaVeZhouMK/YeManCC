// Static check for the repository's block-style workflow files. It does not
// evaluate Actions expressions or execute a release command.
import assert from 'node:assert/strict';

const compositePath = './.github/actions/release-build';
const publishAction = /^softprops\/action-gh-release@\S+$/i;
const evidenceAction = /^actions\/upload-artifact@\S+$/i;
const buildOnly = "${{ inputs.check-only != 'true' }}";
const scalar = text => text.replace(/(?:^|\s+)#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
function lines(text) {
 assert(!/[\x00-\x08\x0b\x0c\x0e-\x1f]|^ *\t/m.test(text), 'INVALID_WORKFLOW_SOURCE');
 return text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => !/^\s*(?:#.*)?$/.test(line));
}
// Nested fields and script text cannot stand in for step-level properties.
function mapping(rows, indent) {
 const map = new Map();
 let entry, name;
 for (const line of rows) {
  const depth = line.search(/\S/);
  if (depth > indent || (depth === indent && name === 'steps' && line.slice(indent).startsWith('- '))) {
   assert(entry, 'ORPHAN_WORKFLOW_VALUE');
   entry.body.push(line);
   continue;
  }
  const key = line.slice(indent).match(/^(?:([\w-]+)|'([\w-]+)'|"([\w-]+)"):(?:\s+|$)(.*)$/);
  assert(depth === indent && key, 'UNSUPPORTED_WORKFLOW_MAPPING: ' + line);
  name = key[1] ?? key[2] ?? key[3];
  assert(!map.has(name), 'DUPLICATE_WORKFLOW_KEY: ' + name);
  entry = {value:scalar(key[4]), body:[]};
  map.set(name, entry);
 }
 return map;
}
const value = (map, key) => map.get(key)?.value;
function child(map, key) {
 if (!map.has(key)) return new Map();
 const {value:text, body} = map.get(key);
 assert.equal(text, '', 'EXPECTED_BLOCK_MAPPING: ' + key);
 return mapping(body, body[0]?.search(/\S/));
}
function steps(map) {
 if (!map.has('steps')) return [];
 assert.equal(value(map, 'steps'), '', 'EXPECTED_BLOCK_STEPS');
 const rows = map.get('steps').body, indent = rows[0]?.search(/\S/);
 const groups = [];
 for (const line of rows) {
  const depth = line.search(/\S/);
  if (depth === indent && line.slice(indent).startsWith('- ')) groups.push([' '.repeat(indent + 2) + line.slice(indent + 2)]);
  else {
   assert(groups.length && depth >= indent + 2, 'UNSUPPORTED_WORKFLOW_STEP: ' + line);
   groups.at(-1).push(line);
  }
 }
 return groups.map(group => mapping(group, indent + 2));
}
function script(step) {
 if (value(step, 'run') !== '|') return [];
 const body = step.get('run').body;
 if (!body.length) return [];
 const indent = Math.min(...body.map(line => line.search(/\S/)));
 return body.map(line => line.slice(indent).trimEnd());
}
const mayContinue = step => ![undefined, 'false'].includes(value(step, 'continue-on-error'));
function required(step, condition, reason) {
 const actual = value(step, 'if');
 assert(!mayContinue(step) && step.has('uses') !== step.has('run') &&
  (actual === condition || (condition === undefined && ['success()', '${{ success() }}'].includes(actual))), reason);
}
const gateCall = (file, root) => `powershell -NoProfile -ExecutionPolicy Bypass -File ${file} -Action ReleaseGate -EvidenceDir (Join-Path ${root} 'Build/Validation/DeckyUpdate/OfficialLoader')`;
const failure = /^if \(\$LASTEXITCODE -ne 0\) \{ throw '[^']+' \}$/;
const hasGateCall = step => script(step).some(line => /^powershell .* -Action ReleaseGate /.test(line));
function gate(step, condition, commands, reason) {
 required(step, condition, reason);
 assert.equal(value(step, 'shell'), 'pwsh', reason + ':SHELL');
 assert.equal(value(child(step, 'env'), 'GITHUB_TOKEN'), '${{ github.token }}', reason + ':TOKEN');
 const body = script(step);
 assert.match(body.pop() ?? '', failure, reason + ':NONZERO_MUST_THROW');
 assert.deepEqual(body, commands, reason + ':SCRIPT');
}
function checkComposite(text) {
 const action = mapping(lines(text), 0), run = child(action, 'runs');
 assert.equal(value(run, 'using'), 'composite', 'RELEASE_ACTION_NOT_COMPOSITE');
 assert.equal(value(child(child(action, 'inputs'), 'check-only'), 'default'), 'false', 'FORMAL_BUILD_MUST_NOT_DEFAULT_TO_CHECK_ONLY');
 const list = steps(run);
 const identity = list.findIndex(step => value(step, 'id') === 'identity');
 const build = list.findIndex(step => script(step).some(line => /^& tools\/publish\.ps1.* -FastRelease$/.test(line)));
 const deckySteps = list.map((step, i) => hasGateCall(step) ? i : -1).filter(i => i >= 0);
 const [early, late] = deckySteps;
 assert(deckySteps.length === 2 && identity >= 0 && identity < early && early < build && build < late, 'REQUIRED_DECKY_GATE_ORDER');
 const admit = list[identity];
 required(admit, undefined, 'FORMAL_BUILD_IDENTITY_MUST_RUN');
 assert.equal(value(admit, 'shell'), 'pwsh');
 const env = child(admit, 'env'), admission = script(admit);
 assert.equal(value(env, 'YMCC_GIT_RELEASE_MODE'), '${{ inputs.mode }}');
 assert.equal(value(env, 'YMCC_RELEASE_CHECK_ONLY'), '${{ inputs.check-only }}');
 assert.match(admission[0] ?? '', /^if \(\$env:YMCC_RELEASE_CHECK_ONLY -cnotin @\('true','false'\)\) \{ throw '[^']+' \}$/, 'CHECK_ONLY_VALUE_MUST_BE_VALIDATED');
 assert.match(admission[1] ?? '', /^if \(\$env:YMCC_GIT_RELEASE_MODE -eq 'formal' -and \$env:YMCC_RELEASE_CHECK_ONLY -eq 'true'\) \{ throw '[^']+' \}$/, 'FORMAL_BUILD_MUST_REJECT_CHECK_ONLY');
 const call = gateCall('tools/decky-loader-upgrade.ps1', '$env:YEMAN_WORKSPACE_ROOT');
 gate(list[early], undefined, [call], 'DECKY_BEFORE_BUILD');
 gate(list[late], buildOnly, [call], 'DECKY_BEFORE_PUBLISH');
 for (const step of list) assert(!mayContinue(step), 'CONTINUE_ON_ERROR_IN_RELEASE_ACTION');
}

export function verifyPublicationWorkflow(text, {file, readComposite, formal = false, expectPublication = formal}) {
 if (!expectPublication && !/softprops\/action-gh-release/i.test(text)) return 0;
 const jobs = child(mapping(lines(text), 0), 'jobs');
 let publishers = 0;
 for (const name of jobs.keys()) {
  const job = child(jobs, name), list = steps(job);
  for (const [i, step] of list.entries()) {
   if (!publishAction.test(value(step, 'uses'))) continue;
   publishers++;
   assert(!mayContinue(job), 'CONTINUE_ON_ERROR_ON_PUBLISH_JOB: ' + file);
   required(step, undefined, 'PUBLISH_MUST_REQUIRE_SUCCESS: ' + file);
   for (const row of list) if (mayContinue(row)) {
    assert(evidenceAction.test(value(row, 'uses')) && !row.has('run'), 'ONLY_EVIDENCE_UPLOAD_MAY_CONTINUE: ' + file);
   }
   const prior = list.slice(0, i), candidates = prior.filter(row => value(row, 'uses') === compositePath);
   if (formal || candidates.length) {
    assert.equal(candidates.length, 1, 'FORMAL_RELEASE_ACTION_REQUIRED: ' + file);
    const candidate = candidates[0], options = child(candidate, 'with');
    required(candidate, undefined, 'FORMAL_RELEASE_ACTION_MUST_RUN: ' + file);
    assert.equal(value(options, 'mode'), 'formal', 'FORMAL_RELEASE_MODE_REQUIRED: ' + file);
    assert([undefined, 'false'].includes(value(options, 'check-only')), 'FORMAL_RELEASE_CANNOT_SKIP_CHECKS: ' + file);
    checkComposite(readComposite());
   } else {
    const gates = prior.filter(hasGateCall);
    assert.equal(gates.length, 1, 'INLINE_GATE_REQUIRED_BEFORE_PUBLICATION: ' + file);
    gate(gates[0], undefined, [
     "$gate = Join-Path $env:GITHUB_WORKSPACE 'tools/decky-loader-upgrade.ps1'",
     "if (-not (Test-Path -LiteralPath $gate -PathType Leaf)) { throw 'Legacy recovery lacks the required official Decky gate; use a current versioned release.' }",
     gateCall('$gate', '$env:GITHUB_WORKSPACE'),
    ], 'HISTORICAL_DECKY_GATE');
   }
  }
 }
 assert(publishers > 0, 'PUBLICATION_STEP_NOT_RECOGNIZED: ' + file);
 return publishers;
}
