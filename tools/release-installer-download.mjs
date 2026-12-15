import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, readFile, stat, unlink } from 'node:fs/promises';
import { get as httpsGet } from 'node:https';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export async function downloadInstaller(args, { get = httpsGet, fetch = globalThis.fetch, trace = console.log } = {}) {
  const [version, revision, destination, jobDir, routeHeader, ...pin] = args;
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[1-9]\d{0,4}$/.test(revision) || !destination || !jobDir || !routeHeader) {
    throw new Error('Expected version, revision, delivery folder, job folder and the YMCC route header');
  }
  const repo = 'DaVeZhouMK/YeManCC', tag = 'v' + version;
  const assetName = 'YeManCC-' + version + '-' + revision + '.exe';
  const filename = '\u5b89\u88c5\u91ce\u86ee\u63a7\u5236\u53f0' + assetName;
  const official = 'https://github.com/' + repo + '/releases/download/' + tag + '/' + assetName;
  const api = 'https://api.github.com/repos/' + repo + '/releases';
  const partial = join(jobDir, assetName + '.part'), target = join(destination, filename);
  const header = await readFile(routeHeader, 'utf8');

  // Read the route policy from its native owner instead of maintaining a second list.
  function setting(name) {
    const expression = header.match(new RegExp('\\b' + name + '\\s*=\\s*(\\d+(?:\\s*\\*\\s*\\d+)*)\\s*[,;]'))?.[1];
    const value = expression?.split('*').reduce((result, part) => result * Number(part), 1);
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Invalid route setting: ' + name);
    return value;
  }
  const probeBytes = setting('probeBytes'), probeMs = setting('probeMs'), idleMs = setting('idleMs');
  const progressBytes = setting('mirrorProgressBytes'), progressMs = setting('mirrorProgressMs');
  const mirrors = ['cdn', 'v6'].map(route => {
    const prefix = header.match(new RegExp('case Route::' + route + ': return "(https://[a-zA-Z0-9.-]+/)" \\+ official;'))?.[1];
    if (!prefix) throw new Error('Missing YMCC route: ' + route);
    return { route, url: prefix + official };
  });
  const userAgent = 'YeManCC-Published-Installer-Delivery';
  function request(url, signal, extra = {}) {
    return new Promise((resolve, reject) => {
      const req = get(url, { signal, timeout: idleMs, headers: {
        'user-agent': userAgent, accept: 'application/octet-stream', 'accept-encoding': 'identity', ...extra,
      } }, resolve);
      req.on('timeout', () => req.destroy(new Error('Transfer idle timeout')));
      req.on('error', reject);
    });
  }
  const metadata = await fetch(api + '/tags/' + tag, { redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { 'user-agent': userAgent, accept: 'application/vnd.github+json' } });
  if (!metadata.ok) throw new Error('Official release metadata HTTP ' + metadata.status);
  const release = await metadata.json();
  const [asset, duplicate] = release.assets.filter(a => a.name === assetName);
  if (release.tag_name !== tag || release.draft || release.prerelease || !release.published_at || !asset || duplicate ||
      asset.browser_download_url !== official || asset.label !== filename || asset.state !== 'uploaded' ||
      !Number.isSafeInteger(asset.id) || asset.id <= 0 || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size < probeBytes || asset.size > 2 ** 31) {
    throw new Error('Official metadata does not identify the requested stable installer');
  }
  // The unattended path is tied to the exact asset the publisher verified.
  // A manual download without a receipt still uses the stable release metadata.
  if (pin.length && (pin.length !== 4 || !Number.isSafeInteger(release.id) || release.id <= 0 ||
      pin[0] !== String(release.id) || pin[1] !== String(asset.id) ||
      pin[2] !== String(asset.size) || pin[3] !== asset.digest)) {
    throw new Error('Installer no longer matches the publication receipt');
  }
  const log = (...fields) => trace(new Date().toISOString(), ...fields);
  log('OFFICIAL_INSTALLER_PINNED', tag, asset.id, asset.size, asset.digest);
  const identityEncoding = response => !response.headers['content-encoding'] || response.headers['content-encoding'] === 'identity';

  async function selectRoute() {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(probeMs)]);
    let winner;
    await Promise.all(mirrors.map(async mirror => {
      const end = probeBytes - 1;
      try {
        const response = await request(mirror.url, signal, { range: 'bytes=0-' + end });
        if (response.statusCode !== 206 || response.headers['content-range'] !== 'bytes 0-' + end + '/' + asset.size || !identityEncoding(response)) {
          response.destroy();
          return;
        }
        let bytes = 0;
        for await (const chunk of response) {
          bytes += chunk.length;
          if (bytes > probeBytes) return;
        }
        if (bytes === probeBytes && !signal.aborted) {
          winner = mirror;
          controller.abort();
        }
      } catch { /* A failed probe cannot block the official route. */ }
    }));
    return winner;
  }

  async function openTransfer(source, signal) {
    const response = await request(source.url, signal);
    if (source.route !== 'github' || ![301, 302, 303, 307, 308].includes(response.statusCode)) return response;
    response.destroy();
    const next = response.headers.location ?? '';
    if (!next.startsWith('https://release-assets.githubusercontent.com/') || /[\\\s#]/.test(next)) {
      throw new Error('Refused a non-GitHub attachment redirect');
    }
    return request(next, signal);
  }

  async function download(source) {
    const response = await openTransfer(source, AbortSignal.timeout(15 * 60 * 1000));
    if (response.statusCode !== 200 || Number(response.headers['content-length'] ?? asset.size) !== asset.size || !identityEncoding(response)) {
      response.destroy();
      throw new Error('Unexpected transfer headers: HTTP ' + response.statusCode);
    }
    let received = 0, checkpoint = 0, nextLog = 16 * 1024 * 1024;
    const sha = createHash('sha256');
    const timeout = source.route === 'github' ? null : setTimeout(() => response.destroy(new Error('Mirror progress timeout')), progressMs);
    const verify = new Transform({ transform(chunk, _encoding, done) {
      received += chunk.length;
      if (received > asset.size) return done(new Error('Installer exceeds the official size'));
      if (timeout && received - checkpoint >= progressBytes) {
        checkpoint = received;
        timeout.refresh();
      }
      if (received >= nextLog) {
        log('DOWNLOADING', source.route, received, '/', asset.size);
        nextLog = received + 16 * 1024 * 1024;
      }
      sha.update(chunk);
      done(null, chunk);
    } });
    try {
      await pipeline(response, verify, createWriteStream(partial, { flags: 'wx' }));
      if (received !== asset.size || 'sha256:' + sha.digest('hex') !== asset.digest) throw new Error('Official size or SHA-256 mismatch');
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  async function existingVerified() {
    const file = await stat(target).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!file) return false;
    if (!file.isFile() || file.size !== asset.size) throw new Error('Destination already exists with a different identity');
    const sha = createHash('sha256');
    for await (const chunk of createReadStream(target)) sha.update(chunk);
    if ('sha256:' + sha.digest('hex') !== asset.digest) throw new Error('Destination already exists with a different SHA-256');
    return true;
  }

  async function deliver() {
    if (await existingVerified()) return log('INSTALLER_ALREADY_VERIFIED', target);
    const selected = await selectRoute();
    const direct = { route: 'github', url: official };
    const assetApi = { route: 'github', url: api + '/assets/' + asset.id };
    const attempts = selected ? [selected, direct, assetApi] : [direct, assetApi, assetApi];
    log('DOWNLOAD_ROUTE_SELECTED', selected?.route ?? 'github');
    for (const [index, source] of attempts.entries()) {
      log('DOWNLOAD_ATTEMPT', index + 1, source === assetApi ? 'github-asset-api' : source.route);
      try {
        await download(source);
      } catch (error) {
        // Never reuse a failed route's partial bytes with another route.
        await unlink(partial).catch(e => { if (e.code !== 'ENOENT') throw e; });
        log('DOWNLOAD_ATTEMPT_FAILED', error.message);
        if (index === attempts.length - 1) throw error;
        continue;
      }
      // Atomically expose the verified file on the same volume, without clobbering an older delivery.
      try {
        await link(partial, target);
      } catch (error) {
        if (error.code !== 'EEXIST' || !await existingVerified()) throw error;
      }
      await unlink(partial);
      return log('INSTALLER_DOWNLOAD_VERIFIED', target, asset.digest);
    }
  }

  await deliver();
}
