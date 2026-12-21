import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { downloadInstaller } from './release-installer-download.mjs';

const [root, exe, version, revision, expectedHash] = process.argv.slice(2);
const tag = 'v' + version;
const name = 'YeManCC-' + version + '-' + revision + '.exe';
const label = '安装野蛮控制台' + name;
assert.equal(basename(exe), label);
const size = (await stat(exe)).size;
const digest = 'sha256:' + expectedHash.toLowerCase();
const official = 'https://github.com/DaVeZhouMK/YeManCC/releases/download/' + tag + '/' + name;
const header = fileURLToPath(new URL('../native/update_download_routes.h', import.meta.url));
const results = [];
await mkdir(root);
const folder = join(root, 'YeManCC完整安装包exe');
await mkdir(folder);
const target = join(folder, label);
const makeHash = async file => {
  const sha = createHash('sha256');
  for await (const chunk of createReadStream(file)) sha.update(chunk);
  return sha.digest('hex');
};
assert.equal(await makeHash(exe), expectedHash.toLowerCase());

// Use the actual installer stream but keep all HTTP operations in this fixture.
async function exercise(mode, reject, reuse = false) {
  const job = join(root, mode);
  await mkdir(job);
  const dest = reuse ? folder : job;
  const file = join(dest, label);
  const asset = { name, label, id: 42, state: 'uploaded', size, digest, browser_download_url: official };
  const release = { id: 100, tag_name: tag, draft: false, prerelease: false, published_at: '2026-01-01', assets: [asset] };
  if (mode === 'changed-id') asset.id++;
  if (mode === 'changed-release') release.id++;
  if (mode === 'changed-size') asset.size++;
  if (mode === 'changed-hash') asset.digest = 'sha256:' + 'a'.repeat(64);
  if (mode === 'duplicate') release.assets.push(asset);
  if (mode === 'occupied') await writeFile(file, 'keep');
  const log = [], requests = [], probes = [];
  const args = [version, revision, dest, job, header, '100', '42', String(size), digest];
  const adaptive = mode.startsWith('slow-');
  const interrupted = mode === 'mid-transfer-close';
  let tick = 0, delay = 0;
  const ranges = [];
  const transport = {
    clock: () => adaptive ? (tick++ ? 16000 + tick + delay : 0) : performance.now(),
    trace: (_time, ...fields) => log.push(fields),
    fetch: async url => {
      assert.equal(url, 'https://api.github.com/repos/DaVeZhouMK/YeManCC/releases/tags/' + tag);
      return { ok: true, json: async () => release };
    },
    get: (url, options, resolve) => {
      const req = new EventEmitter();
      const range = options.headers.range;
      const direct = url === official;
      const host = new URL(url).hostname;
      const accelerated = host === 'cdn.gh-proxy.org' || host === 'v6.gh-proxy.org';
      assert.ok(direct || (accelerated && url.endsWith('/' + official)));
      let response;
      if (range && options.headers['if-range']) {
        const [start, last] = range.slice(6).split('-');
        const end = last ? Number(last) : size - 1;
        ranges.push(range);
        response = last ? Readable.from((async function* () {
          yield Buffer.alloc(131072);
          await new Promise(resolve => setImmediate(resolve));
          if (mode === 'slow-burst') delay = 12500;
          yield Buffer.alloc(131072);
        })()) :
          createReadStream(exe, { start: Number(start), end });
        response.statusCode = 206;
        response.headers = { etag: mode === 'slow-stale' && !last ? '"B"' : '"A"',
          'content-range': 'bytes ' + start + '-' + end + '/' + size };
      } else if (range) {
        probes.push(host);
        const end = Number(range.split('-')[1]);
        assert.ok(accelerated && end > 0 && end < size);
        const ok = mode !== 'no-mirrors' && host === 'v6.gh-proxy.org';
        response = Readable.from(ok ? [Buffer.alloc(end + 1)] : []);
        response.statusCode = ok ? 206 : 503;
        response.headers = { 'content-range': 'bytes 0-' + end + '/' + size };
      } else {
        requests.push(host);
        const corrupt = mode === 'bad-mirror' && accelerated;
        response = corrupt ? Readable.from([Buffer.from('truncated')]) : createReadStream(exe);
        if (interrupted && accelerated) {
          response.destroy();
          response = createReadStream(exe, { end: 1048575 });
        }
        response.statusCode = 200;
        response.headers = { 'content-length': String(size), etag: adaptive || interrupted ? '"A"' : undefined };
      }
      queueMicrotask(() => resolve(response));
      return req;
    },
  };
  const run = () => downloadInstaller(args, transport);
  if (reject) {
    await assert.rejects(run, reject);
    assert.deepEqual([...probes,...requests], []);
    if (mode === 'occupied') assert.equal(await readFile(file, 'utf8'), 'keep');
    else assert.deepEqual(await readdir(dest), []);
  } else {
    await run();
    assert.equal(await makeHash(file), expectedHash.toLowerCase());
    if (mode === 'already-present') {
      assert.deepEqual([...probes,...requests], []);
      assert.equal(log.at(-1)[0], 'INSTALLER_ALREADY_VERIFIED');
    } else {
      assert.deepEqual(probes.sort(), ['cdn.gh-proxy.org','v6.gh-proxy.org']);
      const expected = mode === 'bad-mirror' ? ['v6.gh-proxy.org','github.com'] :
        mode === 'no-mirrors' ? ['github.com'] : ['v6.gh-proxy.org'];
      assert.deepEqual(requests, expected);
      if (interrupted) {
        assert.deepEqual(ranges, ['bytes=1048576-']);
        assert.ok(log.some(row => row[0] === 'DOWNLOAD_ROUTE_RECOVERED'));
      }
      if (adaptive) {
        assert.equal(ranges.length, mode === 'slow-burst' ? 1 : 2);
        if (mode === 'slow-switch') assert.ok(Number(ranges[1].slice(6,-1)) > Number(ranges[0].slice(6).split('-')[0]));
        assert.equal(log.some(row => row[0] === 'DOWNLOAD_ROUTE_SWITCH'), mode === 'slow-switch');
      }
      assert.equal(log.at(-1)[0], 'INSTALLER_DOWNLOAD_VERIFIED');
    }
  }
  assert.ok(!(await readdir(job)).some(n => n.endsWith('.part')));
  results.push({ mode, probes, requests, log, status: 'PASS' });
}
for (const mode of ['changed-id','changed-release','changed-size','changed-hash']) await exercise(mode, /publication receipt/);
await exercise('duplicate', /Official metadata/);
await exercise('occupied', /Destination already exists/);
await exercise('accelerated', null, true);
await exercise('already-present', null, true);
await exercise('bad-mirror');
await exercise('no-mirrors');
await exercise('slow-switch');
await exercise('slow-stale');
await exercise('slow-burst');
await exercise('mid-transfer-close');
const summary = { status: 'INSTALLER_DOWNLOAD_REHEARSAL_OK', count: results.length, digest, size, target, network: false };
await writeFile(join(root, 'result.json'), JSON.stringify({ ...summary, results }, null, 2), { flag: 'wx' });
console.log(JSON.stringify(summary));
