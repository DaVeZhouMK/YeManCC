/** Identity closure for the unchanged legacy power-resume data-URL producer. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { sourcePath } from '../runner.mjs';
import { displayOwnerDirectory } from '../../../boot_modes_fixture/harness.mjs';
import {
  BUNDLED_AUTHORITY_SOURCES, lockBundledNodeTools, classifyBundledInput,
  verifyBundledToolScope, verifyBundledImplementation,
} from '../bundled-node-tool-authority.mjs';

const defaultRoot = path.resolve(import.meta.dirname, '../../../..');
export const POWER_RESUME_TOOL_SOURCES = Object.freeze([
  ...BUNDLED_AUTHORITY_SOURCES, 'tools/ymcc_sim/global/sleep.mjs',
  'tools/fixtures/power_resume_app_source.mjs', 'src/bridge/yeman.ts',
  'tools/boot_modes_fixture/harness.mjs',
  'tools/ymcc_sim/global/sleep-fixtures/power-resume-tool-scope.mjs',
]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hashFile = file => hash(fs.readFileSync(file));
const need = (ok, code) => { if (!ok) throw Error('POWER_RESUME_' + code); };
const key = file => path.resolve(file).toLowerCase();
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
};
const OUTPUTS = Object.freeze({
  '.bundle.mjs': 'exact compiler bytes supplied to the original data-URL import',
  '.metafile.json': 'actual nested compiler dependency table',
  '.migrated.ts': 'original producer with the unchanged legacy source-guard migrations',
  '.import-url.txt': 'exact data URL supplied to the original dynamic import',
});

/** Missing tools block this case while preserving the rest of the sleep catalog. */
export function powerResumeToolDeclaration(repoRoot = defaultRoot, options = {}) {
  try { return { artifactInputs: lockBundledNodeTools(repoRoot, options).tools.map(row => row.path) }; }
  catch (error) { return { artifactInputs: [], blockedReason: 'POWER_RESUME_TOOL_AUTHORITY_UNAVAILABLE: ' + error.message }; }
}

export function beginPowerResumeTools(repoRoot, output, options = {}) {
  const repo = fs.realpathSync(repoRoot);
  verifyBundledImplementation(repo);
  const authority = lockBundledNodeTools(repo, options);
  const retain = options.retainCompileArtifacts === true;
  need(!retain || !!output, 'RETAIN_REQUIRES_OUTPUT');
  let outputFile = null, outputDir = null;
  if (output) {
    const leaf = path.basename(output);
    need(/^[a-z0-9_-][a-z0-9_.-]*\.json$/i.test(leaf) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(leaf), 'INVALID_EVIDENCE_FILENAME');
    outputDir = displayOwnerDirectory(path.dirname(output));
    outputFile = path.join(outputDir, leaf);
    need(!inside(repo, outputDir), 'EVIDENCE_MUST_BE_OUTSIDE_PRODUCT_ROOT');
    fs.mkdirSync(outputDir, { recursive: true });
    verifyEvidenceDirectory(outputDir);
    need(!fs.lstatSync(outputFile, {throwIfNoEntry:false}), 'FRESH_EVIDENCE_REQUIRED');
    for (const suffix of Object.keys(OUTPUTS)) need(!fs.lstatSync(outputFile + suffix, {throwIfNoEntry:false}), 'FRESH_COMPILE_ARTIFACT_REQUIRED');
  }
  const sourceHashes = {};
  for (const relative of [...POWER_RESUME_TOOL_SOURCES,
    'tools/ymcc_sim/global/sleep-fixtures/power-resume-entry.mjs', 'tools/power_resume_selftest.ts',
    'src/bridge/powerResume.ts', 'src/bridge/powerLifecycleState.ts', 'src/App.vue', 'native/main.cpp']) {
    sourceHashes[relative] = hashFile(sourcePath(repo, relative));
  }
  return {
    repo, outputFile, outputDir, retain, authority, sourceHashes, material: new Map(),
    observedSources: new Map(), observedTools: new Map(), assets: [],
    report: { authority, sourceApproval: false, packageClosureComplete: true,
      toolDependencyInputs: [], compiledArtifacts: [], scopeVerified: false,
      capture: retain ? 'full-file' : 'memory-digests' },
  };
}

function verifyEvidenceDirectory(dir) {
  if (dir) need(key(displayOwnerDirectory(dir)) === key(fs.realpathSync(dir)), 'EVIDENCE_DIRECTORY_FORWARDING_REJECTED');
}

function writeOutput(scope, suffix, bytes) {
  need(Object.hasOwn(OUTPUTS, suffix), 'UNDECLARED_OUTPUT');
  need(!scope.material.has(suffix), 'DUPLICATE_OUTPUT');
  const digest = { name: suffix, bytes: bytes.byteLength, sha256: hash(bytes), role: OUTPUTS[suffix] };
  scope.material.set(suffix, { bytes, digest });
  if (scope.retain) {
    verifyEvidenceDirectory(scope.outputDir);
    const file = scope.outputFile + suffix;
    fs.writeFileSync(file, bytes, { flag: 'wx' });
    need(key(fs.realpathSync(file)) === key(file) && hashFile(file) === digest.sha256, 'OUTPUT_FORWARDING_OR_CONTENT_CHANGED');
    scope.assets.push({ path: file, sha256: digest.sha256, role: digest.role });
    scope.sourceHashes[file] = digest.sha256;
  }
  return digest;
}

export function verifyPowerResumeTools(scope) {
  const proof = verifyBundledToolScope(scope.authority, scope.repo);
  verifyEvidenceDirectory(scope.outputDir);
  for (const [suffix, {bytes,digest}] of scope.material) {
    need(Object.hasOwn(OUTPUTS,suffix) && digest.bytes === bytes.byteLength && digest.sha256 === hash(bytes), 'MEMORY_OUTPUT_CHANGED:' + suffix);
  }
  const known = new Set(scope.retain ? Object.keys(OUTPUTS).map(suffix => key(scope.outputFile + suffix)) : []);
  const recorded = new Map();
  for (const row of scope.assets) {
    need(known.has(key(row.path)) && !recorded.has(key(row.path)), 'UNDECLARED_OR_DUPLICATE_OUTPUT');
    need(key(fs.realpathSync(row.path)) === key(row.path) && inside(scope.outputDir, row.path), 'OUTPUT_FORWARDING_REJECTED');
    need(hashFile(row.path) === row.sha256 && scope.sourceHashes[row.path] === row.sha256, 'SOURCE_OR_OUTPUT_CHANGED:' + row.path);
    recorded.set(key(row.path), row.sha256);
  }
  for (const [relative, digest] of Object.entries(scope.sourceHashes)) {
    if (path.isAbsolute(relative)) {
      need(known.has(key(relative)) && recorded.get(key(relative)) === digest, 'UNDECLARED_ABSOLUTE_SOURCE');
    } else {
      need(hashFile(sourcePath(scope.repo, relative)) === digest, 'SOURCE_OR_OUTPUT_CHANGED:' + relative);
    }
  }
  scope.report.scopeVerified = true;
  scope.report.toolDependencyInputs = [...scope.observedTools.values()];
  scope.report.compiledArtifacts = scope.assets;
  scope.report.compiledContent = [...scope.material.values()].map(row => row.digest);
  return { graphSha256: proof.graphSha256, packageCount: proof.packageCount, fileCount: proof.fileCount,
    completeArtifacts: proof.tools.length, toolAuthorityVerified: true };
}

export async function auditedPowerResumeBuild(scope, options) {
  scope.report.beforeCompileProof = verifyPowerResumeTools(scope);
  need(options.stdin && typeof options.stdin.contents === 'string', 'ORIGINAL_STDIN_REQUIRED');
  need(key(process.cwd()) === key(scope.repo), 'COMPILE_CWD_CHANGED');
  const require = createRequire(path.join(scope.repo, 'package.json'));
  need(key(fs.realpathSync(require.resolve('esbuild'))) === key(scope.authority.compilerEntry), 'COMPILER_ENTRY_NOT_BOUND');
  const esbuild = require(scope.authority.compilerEntry);
  const inputPlugin = { name: 'power-resume-bound-inputs', setup(build) {
    build.onLoad({ filter: /\.(?:[cm]?js|jsx|tsx?|json)$/, namespace: 'file' }, ({ path: file }) => {
      const bytes = fs.readFileSync(file);
      const classified = classifyBundledInput(scope.repo, file, bytes, scope.authority);
      (classified.role === 'tool' ? scope.observedTools : scope.observedSources).set(key(fs.realpathSync(file)), classified.row);
      const extension = path.extname(file).slice(1);
      return { contents: bytes.toString('utf8'), resolveDir: path.dirname(file),
        loader: ['ts', 'tsx', 'jsx', 'json'].includes(extension) ? extension : 'js' };
    });
  } };
  const built = await esbuild.build({ ...options, metafile: true, plugins: [inputPlugin, ...(options.plugins ?? [])] });
  need(built.outputFiles.length === 1, 'EXACT_ONE_ORIGINAL_BUNDLE_REQUIRED');
  const observed = new Set();
  let virtualCount = 0;
  for (const [input, metadata] of Object.entries(built.metafile.inputs)) {
    // esbuild names stdin with the original sourcefile; it is not an on-disk read.
    if (input === '<stdin>' || input === options.stdin.sourcefile) {
      need(metadata.bytes === Buffer.byteLength(options.stdin.contents), 'VIRTUAL_STDIN_BYTES_CHANGED');
      scope.report.virtualInput = { path: input, sha256: hash(Buffer.from(options.stdin.contents)),
        sourceFile: 'tools/power_resume_selftest.ts', kind: 'existing exact legacy guard migration' };
      virtualCount++;
      continue;
    }
    need(!input.includes(':') || path.isAbsolute(input), 'UNEXPECTED_VIRTUAL_INPUT');
    const file = path.resolve(scope.repo, input), bytes = fs.readFileSync(file);
    const classified = classifyBundledInput(scope.repo, file, bytes, scope.authority);
    const identity = key(fs.realpathSync(file));
    const loaded = (classified.role === 'tool' ? scope.observedTools : scope.observedSources).get(identity);
    need(loaded?.sha256 === classified.row.sha256 && metadata.bytes === bytes.length, 'METAFILE_INPUT_NOT_OBSERVED:' + input);
    need(!observed.has(identity), 'DUPLICATE_METAFILE_INPUT');
    observed.add(identity);
  }
  need(virtualCount === 1 && observed.size === scope.observedSources.size + scope.observedTools.size, 'METAFILE_INPUT_CLOSURE_CHANGED');
  for (const row of scope.observedSources.values()) scope.sourceHashes[row.path] = row.sha256;
  writeOutput(scope, '.bundle.mjs', built.outputFiles[0].contents);
  writeOutput(scope, '.metafile.json', Buffer.from(JSON.stringify(built.metafile, null, 2) + '\n'));
  writeOutput(scope, '.migrated.ts', Buffer.from(options.stdin.contents));
  scope.report.executedBundleSha256 = hash(built.outputFiles[0].contents);
  scope.report.migratedSourceSha256 = hash(Buffer.from(options.stdin.contents));
  scope.report.afterCompileProof = verifyPowerResumeTools(scope);
  return built;
}

export function originalPowerResumeDataUrl(scope, built) {
  const bytes = Buffer.from(built.outputFiles[0].contents);
  need(hash(bytes) === scope.report.executedBundleSha256, 'EXECUTED_BUNDLE_BYTES_CHANGED');
  verifyPowerResumeTools(scope);
  const url = 'data:text/javascript;base64,' + bytes.toString('base64');
  const recorded = writeOutput(scope, '.import-url.txt', Buffer.from(url));
  scope.report.originalImportUrlSha256 = recorded.sha256;
  scope.report.executionKind = 'original data URL import with exact verified compiler bytes';
  scope.report.beforeExecutionProof = verifyPowerResumeTools(scope);
  return url;
}

export function finishPowerResumeTools(scope, summary) {
  const count = Object.keys(OUTPUTS).length;
  need(scope.material.size === count && scope.assets.length === (scope.retain ? count : 0) && scope.report.beforeExecutionProof, 'COMPLETE_EXECUTED_OUTPUTS_REQUIRED');
  scope.report.afterExecutionProof = verifyPowerResumeTools(scope);
  if (scope.outputFile) {
    const bind = value => ({bytes:Buffer.byteLength(value),sha256:hash(value)});
    if (!scope.retain) {
      const {scope: sharedScope, ...sharedBodies} = summary.sharedSourceBindings;
      summary.sharedSourceBindings = { scope: sharedScope, digestOnly: true,
        digests: Object.fromEntries(Object.entries(sharedBodies).map(([name,body])=>[name,bind(body)])) };
      if (summary.appSourceBindings.sleepPlan) {
        const {scope: planScope, ...planBodies} = summary.appSourceBindings.sleepPlan;
        summary.appSourceBindings.sleepPlan = { scope: planScope, digestOnly: true,
          digests: Object.fromEntries(Object.entries(planBodies).map(([name,body])=>[name,bind(body)])) };
      }
    }
    verifyEvidenceDirectory(scope.outputDir);
    fs.writeFileSync(scope.outputFile, JSON.stringify({ ...summary, sourceApproval: false,
      sourceHashes: scope.sourceHashes, toolScope: scope.report }, null, 2) + '\n', { flag: 'wx' });
  } else {
    console.log('POWER_RESUME_RECEIPT '+JSON.stringify({status:summary.status,casesExecuted:summary.casesExecuted,
      selectedCase:summary.selectedCase,capture:scope.report.capture,scopeVerified:scope.report.scopeVerified,
      graphSha256:scope.authority.graphSha256,compiledContent:scope.report.compiledContent,
      operatingSystemSleepPerformed:summary.operatingSystemSleepPerformed}));
  }
  return scope.outputFile;
}
