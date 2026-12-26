import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { claimedPeerBuildEnv } from './build-session-claim-peer.mjs';

const entry = fileURLToPath(new URL('../../virtual_target_return_cold_execution_selftest.mjs', import.meta.url));
const workspace = fileURLToPath(new URL('../../../../../../Testing/YMCC/Workspace/', import.meta.url));
const withoutDeadline = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'YMCC_SIM_CASE_DEADLINE_EPOCH_MS'));

for (const [name, value, expected] of [
  ['empty', '', 'COLD_RETURN_INVALID_DEADLINE'],
  ['malformed', 'not-a-timestamp', 'COLD_RETURN_INVALID_DEADLINE'],
  ['expired', '1', 'COLD_RETURN_DEADLINE_EXHAUSTED:admission'],
]) {
  test(`cold return rejects ${name} deadline before preparation`, () => {
    const root = fs.mkdtempSync(path.join(workspace, 'vc-admission-test-'));
    try {
      const out = path.join(root, 'run');
      const env = withoutDeadline();
      env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS = value;
      const result = spawnSync(process.execPath, [entry, '--out', out, '--toolchain', path.join(root, 'missing-toolchain'), '--case', 'guard/visibility-unknown'], {
        env, timeout: 5000, encoding: 'utf8', windowsHide: true,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.match(result.stderr, new RegExp(`AssertionError.*${expected}`));
      assert.deepEqual(fs.readdirSync(root), []);
    } finally {
      fs.rmdirSync(root);
    }
  });
}

test('cold return rejects a missing toolchain receipt before writing output', () => {
  const root = fs.mkdtempSync(path.join(workspace, 'vc-admission-test-'));
  try {
    const out = path.join(root, 'run');
    const result = spawnSync(process.execPath, [entry, '--out', out, '--toolchain', path.join(root, 'missing-toolchain'), '--case', 'win4/ps-edge-present-after-writer-exit'], {
      env: withoutDeadline(), timeout: 5000, encoding: 'utf8', windowsHide: true,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ENOENT.*build-environment\.json/);
    assert.deepEqual(fs.readdirSync(root), []);
  } finally {
    fs.rmdirSync(root);
  }
});

for (const [name, sdk, reason] of [
  ['outside', () => 'C:/unusable-ymcc-sdk', /COLD_RETURN_OUTSIDE_WORKSPACE/],
  ['missing', root => path.join(root, 'missing-sdk'), /COLD_RETURN_MANAGED_SDK_HOST_MISSING_OR_REDIRECTED/],
]) {
  test(`cold return rejects managed SDK (${name}) before writing output`, () => {
    const root = fs.mkdtempSync(path.join(workspace, 'vc-admission-test-'));
    try {
      const result = spawnSync(process.execPath, [entry, '--out', path.join(root, 'run'), '--toolchain', path.join(root, 'missing-toolchain'), '--session-claimed-offer', sdk(root)], {
        env: withoutDeadline(), timeout: 5000, encoding: 'utf8', windowsHide: true,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.match(result.stderr, reason);
      assert.deepEqual(fs.readdirSync(root), []);
    } finally {
      fs.rmdirSync(root);
    }
  });
}

test('managed peer replaces inherited output and cache paths regardless of case', () => {
  const dir = path.join(workspace, 'output', 'managed-peer');
  const sdk = path.join(workspace, 'sdk');
  const paths = {TEMP:dir,TMP:dir,TMPDIR:dir,DOTNET_CLI_HOME:dir,NUGET_PACKAGES:path.join(dir,'packages'),
    NUGET_HTTP_CACHE_PATH:path.join(dir,'nuget-http'),NUGET_SCRATCH:path.join(dir,'nuget-scratch'),
    NUGET_PLUGINS_CACHE_PATH:path.join(dir,'nuget-plugins'),DOTNET_ROOT:sdk};
  const inherited = Object.fromEntries(Object.keys(paths).flatMap(key => [[key,'C:/outside'],[key.toLowerCase(),'C:/outside']]));
  Object.assign(inherited, {SystemRoot:'C:/Windows', msbuildsdkspath:'C:/outside', dotnet_host_path:'C:/outside'});
  const redirects = ['OutDir','baseoutputpath','OUTPUTPATH','intermediateoutputpath','BaseIntermediateOutputPath',
    'MSBuildProjectExtensionsPath','ArtifactsPath','UseArtifactsOutput','RestorePackagesPath','RestoreOutputPath',
    'PublishDir','PackageOutputPath','CompilerGeneratedFilesOutputPath','MSBuildDebugPath','MSBUILDLOGTASKINPUTS',
    'DOTNET_BUNDLE_EXTRACT_BASE_DIR','NUGET_FALLBACK_PACKAGES'];
  for(const key of redirects)inherited[key]='C:/outside';
  const env = claimedPeerBuildEnv(dir, sdk, inherited);
  for(const key of redirects)assert.equal(env[key], undefined);
  for (const [key, expected] of Object.entries(paths)) {
    assert.deepEqual(Object.keys(env).filter(candidate => candidate.toUpperCase() === key), [key]);
    assert.equal(env[key], expected);
  }
  assert.equal(env.SystemRoot, inherited.SystemRoot);
  assert.equal(env.msbuildsdkspath, undefined);
  assert.equal(env.dotnet_host_path, undefined);
  assert.equal(env.DOTNET_CLI_USE_MSBUILD_SERVER, '0');
});

test('transient managed entry cleans its private scratch on admission failure', () => {
  const result = spawnSync(process.execPath, [entry, '--toolchain', path.join(workspace, 'missing-toolchain'), '--session-claimed-offer', 'C:/unusable-ymcc-sdk'], {
    env: withoutDeadline(), timeout: 5000, encoding: 'utf8', windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /COLD_RETURN_OUTSIDE_WORKSPACE/);
  assert.match(result.stdout, /YMCC_FIXTURE_CLEANUP_OK: [^\r\n]*[\\/]hwinfo-cold-return-single\r?\n/);
  assert.match(result.stdout, /\{"scratchCleaned":true\}/);
});
