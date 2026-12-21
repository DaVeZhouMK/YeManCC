import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadReleaseZip } from './release-installer-download.mjs';

const [version, folder, target] = process.argv.slice(2);
const header = fileURLToPath(new URL('../native/update_download_routes.h', import.meta.url));
await mkdir(target);
async function digest(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return 'sha256:' + hash.digest('hex');
}
for (const kind of ['program', 'source']) {
  const name = kind === 'program' ? 'YeManCC.zip' : 'YeManCC-source-v' + version + '.zip';
  const path = join(folder, name);
  const size = (await stat(path)).size;
  const official = 'https://github.com/DaVeZhouMK/YeManCC/releases/download/v' + version + '/' + name;
  const asset = { id: 123, name, browser_download_url: official, state: 'uploaded', size, digest: await digest(path) };
  const release = { id: 222, tag_name: 'v' + version, draft: false, prerelease: false, published_at: 'fixture', assets: [asset] };
  const args = [version, kind, target, target, header, '222', '123', String(size), asset.digest];
  const transfers = [];
  const transport = {
    fetch: async () => ({ ok: true, json: async () => release }),
    trace: () => {},
    get: (url, options, resolve) => {
      const range = options.headers.range;
      const end = range ? Number(range.split('-')[1]) : size - 1;
      const response = createReadStream(path, { end });
      response.statusCode = range ? 206 : 200;
      response.headers = { 'content-length': String(end + 1), 'content-range': 'bytes 0-' + end + '/' + size };
      if (!range) transfers.push(url);
      queueMicrotask(() => resolve(response));
      return new EventEmitter();
    }
  };
  await assert.rejects(downloadReleaseZip(args.slice(0,5), transport), /publication receipt/);
  await assert.rejects(downloadReleaseZip(args.with(6,'124'), transport), /publication receipt/);
  assert.equal(transfers.length, 0);
  await downloadReleaseZip(args, transport);
  assert.equal(transfers.length, 1);
  assert.ok(['cdn','v6'].some(route => transfers[0] === 'https://' + route + '.gh-proxy.org/' + official));
  assert.equal(await digest(join(target, name)), asset.digest);
}
console.log(JSON.stringify({status:'ZIP_ACCELERATION_VERIFIED', network:false, count:2}));
