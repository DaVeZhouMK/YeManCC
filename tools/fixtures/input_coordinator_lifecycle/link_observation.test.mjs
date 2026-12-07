import test from 'node:test';
import assert from 'node:assert/strict';
import { observeLinkLibraries, observeBuildStages } from './link_observation.mjs';

test('build timings preserve midnight rollover and reject a truncated marker sequence', () => {
  const log = ['fixture-tu', 'dsu-tu', 'steam-recovery-tu', 'link'].flatMap(name => [
    `YMCC_BUILD_STAGE ${name} START 23:59:59.90`,
    `YMCC_BUILD_STAGE ${name} END  0:00:00,10 0`,
  ]).join('\r\n');
  const observation = observeBuildStages(log);
  assert.equal(observation.status, 'OBSERVED');
  assert.deepEqual(observation.stages.map(row => row.elapsedMs), [200, 200, 200, 200]);
  assert.equal(observeBuildStages(log.slice(0, log.lastIndexOf('\r\n'))).status, 'INCOMPLETE');
  const failedFirst = observeBuildStages(log.replace('0:00:00,10 0', '0:00:00,10 2'));
  assert.equal(failedFirst.status, 'INCOMPLETE');
  assert.deepEqual(failedFirst.stages.map(({ name, exitCode }) => [name, exitCode]), [['fixture-tu', 2]]);
  const crashed = observeBuildStages(log.replace('0:00:00,10 0', '0:00:00,10 -1073741819'));
  assert.equal(crashed.status, 'INCOMPLETE');
  assert.deepEqual(crashed.stages.map(({ name, exitCode, elapsedMs }) => [name, exitCode, elapsedMs]), [['fixture-tu', -1073741819, 200]]);
  const failedLink = observeBuildStages(log.replace(/0$/, '2'));
  assert.equal(failedLink.status, 'OBSERVED');
  assert.equal(failedLink.stages.at(-1).exitCode, 2);
});

test('repeated MSVC searches hash each resolved path once without merging distinct libraries', () => {
  const reads = [];
  const result = observeLinkLibraries([
    '    Searching C:\\Program Files\\SDK\\user32.lib:',
    '    Searching c:/program files/sdk/USER32.LIB:',
    '    Searching D:\\alternate\\user32.lib:',
  ].join('\r\n'), file => { reads.push(file); return Buffer.from('abc'); });
  assert.equal(result.status, 'OBSERVED_POST_BUILD_ONLY');
  assert.equal(result.searchRows, 3);
  assert.deepEqual(reads, ['C:\\Program Files\\SDK\\user32.lib', 'D:\\alternate\\user32.lib']);
  assert.deepEqual(result.libraries.map(({ bytes, sha256 }) => [bytes, sha256]),
    Array(2).fill([3, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad']));
  assert.equal(result.cacheAuthority, false);
});

test('missing, unreadable and unresolved library observations never authorize reuse', () => {
  const missing = () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); };
  const unreadable = observeLinkLibraries('    Searching C:\\sdk\\lost.lib:', missing);
  assert.equal(unreadable.status, 'OBSERVATION_INCOMPLETE');
  assert.deepEqual(unreadable.libraries, [{ path: 'C:\\sdk\\lost.lib', readError: 'ENOENT' }]);
  for (const [text, status] of [['', 'OBSERVATION_INCOMPLETE'], ['Searching sdk\\lost.lib:', 'UNRESOLVED_LIBRARY_PATH']]) {
    assert.deepEqual(observeLinkLibraries(text, () => assert.fail('unexpected file read')).status, status);
    assert.equal(observeLinkLibraries(text, missing).cacheAuthority, false);
  }
});
