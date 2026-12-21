import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, readFile, stat, unlink } from 'node:fs/promises';
import { get as httpsGet } from 'node:https';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

export function downloadInstaller(args, transport) {
  return downloadAsset(args, false, transport);
}

export function downloadReleaseZip(args, transport) {
  return downloadAsset(args, true, transport);
}

async function downloadAsset(args, zip, { get = httpsGet, fetch = globalThis.fetch, trace = console.log, clock = () => performance.now() } = {}) {
  const [version, revision, destination, jobDir, routeHeader, ...pin] = args;
  if (!/^\d+\.\d+\.\d+$/.test(version) || !zip && !/^[1-9]\d{0,4}$/.test(revision) || !destination || !jobDir || !routeHeader) {
    throw new Error('Expected version, revision, delivery folder, job folder and the YMCC route header');
  }
  if (zip && (pin.length !== 4 || !['program','source'].includes(revision))) throw new Error('A ZIP requires the publication receipt');
  const repo = 'DaVeZhouMK/YeManCC', tag = 'v' + version;
  const assetName = zip ? (revision === 'program' ? 'YeManCC.zip' : 'YeManCC-source-' + tag + '.zip')
    : 'YeManCC-' + version + '-' + revision + '.exe';
  const filename = zip ? assetName : '\u5b89\u88c5\u91ce\u86ee\u63a7\u5236\u53f0' + assetName;
  const official = 'https://github.com/' + repo + '/releases/download/' + tag + '/' + assetName;
  const api = 'https://api.github.com/repos/' + repo + '/releases';
  const partial = join(jobDir, assetName + '.' + randomUUID() + '.part'), target = join(destination, filename);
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
  const slowMs = setting('slowMs'), slowBps = setting('slowBps'), cooldownMs = setting('cooldownMs');
  const lateCooldownMs = setting('lateCooldownMs');
  const severeBps = setting('severeBps'), fastRetryMs = setting('fastRetryMs');
  const raceLimit = setting('raceLimit'), raceMs = setting('raceMs');
  const mirror = route => {
    const prefix = header.match(new RegExp('case Route::' + route + ': return "(https://[a-zA-Z0-9.-]+/)" \\+ official;'))?.[1];
    if (!prefix) throw new Error('Missing YMCC route: ' + route);
    return { route, url: prefix + official };
  };
  const mirrors = ['cdn', 'v6'].map(mirror);
  const backup = mirror('backup');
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
      asset.browser_download_url !== official || (!zip && asset.label !== filename) || asset.state !== 'uploaded' ||
      !Number.isSafeInteger(asset.id) || asset.id <= 0 || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size < probeBytes || asset.size > 2 ** 31) {
    throw new Error('Official metadata does not identify the requested stable asset');
  }
  // The unattended path is tied to the exact asset the publisher verified.
  // A manual download without a receipt still uses the stable release metadata.
  if (pin.length && (pin.length !== 4 || !Number.isSafeInteger(release.id) || release.id <= 0 ||
      pin[0] !== String(release.id) || pin[1] !== String(asset.id) ||
      pin[2] !== String(asset.size) || pin[3] !== asset.digest)) {
    throw new Error('Asset no longer matches the publication receipt');
  }
  const log = (...fields) => trace(new Date().toISOString(), ...fields);
  log(zip ? 'OFFICIAL_ZIP_PINNED' : 'OFFICIAL_INSTALLER_PINNED', tag, asset.id, asset.size, asset.digest);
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

  function matchesRange(res, offset, last, tag) {
    return res.statusCode === 206 && identityEncoding(res) && res.headers.etag === tag &&
      res.headers['content-range'] === 'bytes ' + offset + '-' + last + '/' + asset.size &&
      Number(res.headers['content-length'] ?? last - offset + 1) === last - offset + 1;
  }

  // Measure concurrently. A fast first half alone cannot qualify a route.
  async function challenge(mirror, offset, tag, rate, transferSignal) {
    const end = offset + probeBytes * 2 - 1;
    const started = clock();
    const signal = AbortSignal.any([transferSignal, AbortSignal.timeout(raceMs)]);
    const sample = await request(mirror.url, signal, { range: 'bytes=' + offset + '-' + end, 'if-range': tag });
    if (!matchesRange(sample, offset, end, tag)) { sample.destroy(); return false; }
    let bytes = 0, half;
    for await (const chunk of sample) {
      bytes += chunk.length;
      if (bytes > probeBytes * 2) return false;
      if (bytes >= probeBytes && half === undefined) half = clock();
    }
    const now = clock();
    return bytes === probeBytes * 2 && !signal.aborted && now - started <= raceMs &&
      bytes * 2000 > rate * 3 * (now - started) && probeBytes * 2000 > rate * 3 * (now - half);
  }

  async function resume(mirror, offset, tag, transferSignal) {
    const headers = new AbortController();
    const timer = setTimeout(() => headers.abort(), raceMs);
    try {
      const next = await request(mirror.url, AbortSignal.any([transferSignal, headers.signal]),
        { range: 'bytes=' + offset + '-', 'if-range': tag });
      if (matchesRange(next, offset, asset.size - 1, tag)) return next;
      next.destroy();
    } finally { clearTimeout(timer); }
  }

  async function download(source) {
    const control = new AbortController();
    let response = await openTransfer(source, control.signal);
    if (response.statusCode !== 200 || Number(response.headers['content-length'] ?? asset.size) !== asset.size || !identityEncoding(response)) {
      response.destroy();
      throw new Error('Unexpected transfer headers: HTTP ' + response.statusCode);
    }
    let received = 0, nextLog = 16 * 1024 * 1024, races = 0, nextRace = 0, recoveries = 0;
    const sha = createHash('sha256');
    async function* chunks() {
      while (response) {
        const current = response;
        let checkpoint = received, offset = received, start = clock();
        const tag = current.headers.etag;
        let pending, interrupted;
        const resumable = typeof tag === 'string' && /^"[!#-~]*"$/.test(tag);
        const timeout = source.route === 'github' ? null : setTimeout(() => current.destroy(new Error('Mirror progress timeout')), progressMs);
        try {
          for await (const chunk of current) {
            received += chunk.length;
            if (received > asset.size) throw new Error('Asset exceeds the official size');
            if (timeout && received - checkpoint >= progressBytes) {
              checkpoint = received;
              timeout.refresh();
            }
            if (received >= nextLog) {
              log('DOWNLOADING', source.route, received, '/', asset.size);
              nextLog = received + 16 * 1024 * 1024;
            }
            sha.update(chunk);
            yield chunk;
            const now = clock();
            if (pending?.done) {
              const { node, base, won } = pending;
              pending = undefined;
              if (won && (received - base) * 3 < probeBytes * 4 && asset.size - received >= 2 ** 21) {
                const replacement = await resume(node, received, tag, control.signal).catch(() => undefined);
                if (replacement) {
                  log('DOWNLOAD_ROUTE_SWITCH', source.route, node.route, received);
                  response = replacement;
                  source = node;
                  break;
                }
              }
            }
            if (pending || now - start < slowMs) continue;
            const rate = (received - offset) * 1000 / (now - start);
            start = now;
            offset = received;
            if (rate >= slowBps || races >= raceLimit || now < nextRace || asset.size - received < 2 ** 21 ||
                !resumable) continue;
            const other = source.route === 'cdn' ? mirrors[1] : mirrors[0];
            const round = races++ % 3;
            const node = round === 2 ? backup : round === 1 ? (source.route === 'github' || source === backup ? mirrors[1] : source) : other;
            nextRace = now + (races < 3 && rate < severeBps ? fastRetryMs : races < 4 ? cooldownMs : lateCooldownMs);
            const trial = pending = { node, base: received, done: false };
            challenge(node, received, tag, rate, control.signal).catch(() => false).then(won => {
              trial.won = won;
              trial.done = true;
            });
          }
        } catch (error) {
          if (!current.errored || current.errored !== error) throw error;
          interrupted = error;
        } finally {
          if (timeout) clearTimeout(timeout);
          current.destroy();
        }
        if (response !== current) continue;
        if (resumable && received >= probeBytes && received < asset.size && recoveries < 2) {
          const node = recoveries++ === 0 ? (source.route === 'cdn' ? mirrors[1] : mirrors[0]) : backup;
          const replacement = await resume(node, received, tag, control.signal).catch(() => undefined);
          if (replacement) {
            log('DOWNLOAD_ROUTE_RECOVERED', source.route, node.route, received);
            response = replacement;
            source = node;
            continue;
          }
        }
        if (interrupted) throw interrupted;
        return;
      }
    }
    try {
      await pipeline(chunks(), createWriteStream(partial, { flags: 'wx' }));
      if (received !== asset.size || 'sha256:' + sha.digest('hex') !== asset.digest) throw new Error('Official size or SHA-256 mismatch');
    } finally {
      control.abort();
      response.destroy();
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
    if (await existingVerified()) return log(zip ? 'ZIP_ALREADY_VERIFIED' : 'INSTALLER_ALREADY_VERIFIED', target);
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
      return log(zip ? 'ZIP_DOWNLOAD_VERIFIED' : 'INSTALLER_DOWNLOAD_VERIFIED', target, asset.digest);
    }
  }

  await deliver();
}
