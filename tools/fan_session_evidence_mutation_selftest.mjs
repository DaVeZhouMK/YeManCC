/** No product files are edited: mutate only esbuild's in-memory load of one module. */
import {withMonitorModelOutput,withFreshFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const root = process.cwd();
const explicit=process.env.FAN943_MUTATION_OUTPUT;
const perform=run=>explicit?withFreshFixtureOutput(path.resolve(explicit),run,{boundedOutput:true}):withMonitorModelOutput(null,'fan-session',run);
await perform(async output=>{
const {build}=await import('esbuild');
const bridge = path.resolve('src/bridge/fanHost.ts');
const policy = path.resolve('src/bridge/fanSessionEvidence.ts');
const original = readFileSync(bridge, 'utf8').replace(/\r\n/g, '\n');
const originalPolicy = readFileSync(policy, 'utf8').replace(/\r\n/g, '\n');
const replace = (source, a, b) => { if (!source.includes(a)) throw new Error('mutation anchor absent: ' + a); return source.replace(a, b); };
const mutants = [
  ['stale-flags', bridge, replace(original, "if (evidence.freshness === 'stale' || evidence.freshness === 'future' || evidence.freshness === 'invalid') {", 'if (false) {')],
  ['future-ready', bridge, replace(original, "const mismatchedGeneration = evidence.freshness === 'stale' || evidence.freshness === 'future';", "const mismatchedGeneration = evidence.freshness === 'stale';")],
  ['explicit-false-ready', bridge, replace(replace(original, "if (remote.controlAccepting === false) return 'waiting';", '// mutant ignores explicit false'), "if (remote.controlAccepting === undefined && (phase === 'Ready' || phase === 'AwaitingControl')", "if ((remote.controlAccepting === undefined || remote.controlAccepting === false) && (phase === 'Ready' || phase === 'AwaitingControl')")],
  ['fresh-open-proof-removed', bridge, replace(original, '    this.explicitOpenBinding = { sessionGeneration: this.sessionGeneration, powerGeneration: generation };', '    // mutant discards completed explicit HC Open proof')],
  ['lease-cleared-dereference', bridge, replace(original, 'this.adapter.releaseControl(cleanupLeaseId)', 'this.adapter.releaseControl(this.lease.leaseId)')],
  ['old-rearm-shared-with-new-intent', bridge, replace(original, 'if (existing.intentRevision === intentRevision && existing.sessionGeneration === sessionGeneration\n          && existing.requirePublishedWake === requirePublishedWake\n          && existing.requestCurrent === startup.isCurrent) return existing.promise;', 'return existing.promise;')],
  ['positive-receipt-borrows-zero-proof', policy, replace(originalPolicy, 'if (generation === 0 && isNoPowerOperationReceipt(remote) && isCompleteAdmissibleHcSession(remote)) {', 'if (isCompleteAdmissibleHcSession(remote)) {')],
];
const witnesses={
  'stale-flags': /: stale\/future\/conflicting snapshot cannot poison live session\n\s+at check \(/,
  'future-ready': /: future cannot pass Ready\n\s+at check \(/,
  'explicit-false-ready': /: explicit-false cannot pass Ready\n\s+at check \(/,
  'fresh-open-proof-removed': /Error: FAN_RESUME_WAIT_DEADLINE:Ready\n\s+at FanHostLifecycle\.settleResumeWait /,
  'lease-cleared-dereference': /TypeError: Cannot read properties of null \(reading 'leaseId'\)\n\s+at FanHostLifecycle\./,
  'old-rearm-shared-with-new-intent': /Error: FAN_RESUME_WAIT_CANCELLED:new-pending-curve-intent\n\s+at FanHostLifecycle\.settleResumeWait /,
  'positive-receipt-borrows-zero-proof': /: future cannot pass Ready\n\s+at check \(/,
};
const results = [];
for (const [name, changedPath, contents] of [['baseline',null,null],...mutants]) {
  let injected=false;
  const bundle=await build({ entryPoints: ['tools/fan_session_evidence_selftest.ts'], bundle: true, platform: 'node', format: 'esm', write:false,
    alias: { '@': path.join(root, 'src') }, logLevel: 'silent', plugins: [{ name: 'memory-only-fan-mutant', setup(b) {
      b.onLoad({ filter: /fan(?:Host|SessionEvidence)\.ts$/ }, args => path.resolve(args.path) === changedPath ? (injected=true,{ contents, loader: 'ts' }) : undefined);
    } }] });
  if(changedPath&&!injected)throw Error('Missing mutation target '+name);
  const input=bundle.outputFiles[0].contents;
  const run = spawnSync(process.execPath, ['--input-type=module','-'], { input,cwd: root, windowsHide: true, encoding: 'utf8', timeout: 30000 });
  if(run.error)throw run.error;
  if(!changedPath){
    if(run.status!==0)throw Error(run.stderr.slice(-900));
    const summary=JSON.parse(run.stdout.trim().split('\n').at(-1));
    if(!summary.ok||!summary.assertions||summary.hardwareCalls!==0)throw Error('Baseline evidence missing');
    console.log('Baseline checks='+summary.assertions);
    continue;
  }
  if(output)writeFileSync(path.join(output, name + '.out'), (run.stdout ?? '') + (run.stderr ?? ''));
  const killed = run.status===1 && witnesses[name].test(run.stderr.replaceAll('\r\n','\n'));

  results.push({ name, exit: run.status, detected: killed, output: output && path.join(output, name + '.out'), hardwareCalls: 0 });
  console.log(name + ': ' + (killed ? 'DETECTED' : 'NOT_DETECTED'));
  if (!killed) console.log(run.stderr.slice(-500));
}
if(results.some(r=>!r.detected))throw Error('undetected mutant');
if(output)writeFileSync(path.join(output, 'mutation-results.json'), JSON.stringify({ ok: true, count: results.length, productFilesModified: false, results }, null, 2));
console.log('FAN943_MUTATION_PASS count=' + results.length);
});
