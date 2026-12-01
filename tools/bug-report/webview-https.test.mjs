import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer, get as httpsGet } from 'node:https';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { startEdge } from './caddy.fixture.mjs';
import { isIssueNumber, isReportBuild, makeServer, reportKey } from './relay.mjs';
import { readPublicReport } from './read-issue.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  'existing-issue': { type: 'string' }, caddy: { type: 'string' }, reserved: { type: 'boolean' },
} });
const issueArg = values['existing-issue'];
assert.ok(positionals.length === 1 && (issueArg === undefined || (/^[1-9]\d*$/.test(issueArg) && isIssueNumber(Number(issueArg)))),
  'Usage: webview-https.test.mjs DIRECTORY [--existing-issue NUMBER] [--caddy PATH] [--reserved]');
const reserved = !!values.reserved;
assert.ok(!reserved || (!issueArg && !values.caddy), '--reserved only uses a loopback sentinel');
const root = resolve(positionals[0]);
const source = file => new URL(`../../${file}`, import.meta.url);
const json = async file => JSON.parse((await readFile(source(file), 'utf8')).replace(/^\uFEFF/, ''));
const { version } = await json('version.json');
assert.ok(isReportBuild(version), 'Invalid fixture source version');
const realIssue = issueArg === undefined ? undefined : Number(issueArg);
const virtualReport = { build: version, rule: 'virtual.host-epoch-missing' };
const expected = [virtualReport];
const githubReads = [];
async function readExisting() {
  const report = await readPublicReport(realIssue);
  githubReads.push(report);
  return report;
}
if (realIssue) assert.deepEqual(await readExisting(), virtualReport, 'Issue must match the supported fault and the current source version');
else expected.push({ build: version, rule: 'runtime.window-error', route: 'settings' });
const issue = realIssue ?? 9001;
const tls = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `
  $ErrorActionPreference = 'Stop'
  $rsa = [Security.Cryptography.RSA]::Create(2048)
  $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=YMCC local HTTPS fixture', $rsa,
    [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $san = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $san.AddIpAddress([Net.IPAddress]::Loopback)
  $request.CertificateExtensions.Add($san.Build())
  $cert = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5), [DateTimeOffset]::UtcNow.AddHours(1))
  @{ cert = $cert.ExportCertificatePem(); key = $rsa.ExportPkcs8PrivateKeyPem() } | ConvertTo-Json -Compress
`], { encoding: 'utf8', windowsHide: true });
assert.equal(tls.status, 0, tls.stderr || 'Could not generate the ephemeral TLS fixture certificate');
const { cert, key } = JSON.parse(tls.stdout);

const calls = [], submissions = [];
const app = makeServer({ allowedBuilds: new Set([version]), publish: async reports => {
  submissions.push(reports);
  assert.deepEqual(reports, expected, 'unexpected diagnostic in fixture');
  // A receipt for the real issue requires a fresh GitHub read after the actual client request.
  if (realIssue) assert.deepEqual(await readExisting(), reports[0]);
  return reports.map(report => ({ key: reportKey(report), issue }));
} });
const listener = app.listeners('request')[0];
const viaEdge = !!values.caddy;
let edge, drops = 0;
const onRequest = (req, res) => {
  calls.push({ method: req.method, origin: req.headers.origin, cookie: !!req.headers.cookie, authorization: !!req.headers.authorization,
    crossedBoundary: existsSync(join(root, 'due')) });
  if (viaEdge && req.method === 'POST' && calls.at(-1).crossedBoundary && drops === 0) {
    drops++;
    req.socket.destroy();
    return;
  }
  void listener(req, res);
};
const server = viaEdge ? createHttpServer(onRequest) : createServer({ cert, key }, onRequest);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const { port } = server.address();
  await writeFile(join(root, 'leaf.pem'), cert, { flag: 'wx' });
  if (viaEdge) {
    await writeFile(join(root, 'leaf.key'), key, { flag: 'wx' });
    edge = await startEdge(values.caddy, root, port);
    const probe = httpsGet(`${edge.origin}/fixture-not-a-report`, { ca: cert, signal: AbortSignal.timeout(3000) });
    const [reply] = await once(probe, 'response');
    assert.equal(reply.statusCode, 404, 'Caddy must not forward other paths');
    reply.resume();
    await once(reply, 'end');
    assert.deepEqual(calls, [], 'A non-report path reached the relay');
  }
  const endpoint = `${edge?.origin ?? `https://127.0.0.1:${port}`}/v1/bug-reports`;
  const defaults = await json('PowerControl/settings-defaults-v1.json');
  const baseline = await json('PowerControl/settings-baseline.json');
  defaults[baseline.stampKey] = { id: baseline.id, revision: baseline.revision, legacyImported: true };
  const virtualOutput = { state: 'active', requestedPersona: 'elite', boundPersona: 'elite', hostAlive: true, prepared: true,
    neutralized: true, frameAccepted: true, sourceLive: true, sourceCurrent: true };
  if (reserved) defaults.ui.bugReports = { enabled: true, hours: 1 };
  await writeFile(join(root, 'fixture.json'), JSON.stringify({ settings: defaults, endpoint, virtualOutput, reserved }), { flag: 'wx' });
  const reportKeys = expected.map(reportKey).sort();
  // The browser sees real time for Chromium/networking and a simulated 24h for the app scheduler.
  await writeFile(join(root, 'scenario.js'), `(() => {
    if (window.top !== window || location.origin !== 'https://app.localhost') return;
    const now = Date.now.bind(Date);
    const hour = 3_600_000;
    const expectedKeys = ${JSON.stringify(reportKeys)};
    let offset = 0;
    Date.now = () => now() + offset;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const post = (fixture, step) => chrome.webview.postMessage({ fixture, step });
    const originalError = console.error.bind(console);
    console.error = (...args) => {
      if (typeof args[0] === 'string' && args[0].startsWith('[YeManCC]')) post('diagnostic', args.map(String).join(' ').slice(0, 2400));
      originalError(...args);
    };
    const card = () => document.querySelector('.bug-report');
    const status = () => card()?.querySelector('[role=status]')?.textContent ?? '';
    const queued = () => JSON.parse(localStorage.getItem('ymcc.bug-report.v1') || '{}');
    const previous = JSON.stringify({ enabled: true, hours: 1, anchor: now() - 2 * hour, savedAt: now(), retryAt: 0,
      ack: [], pending: [{ report: { build: ${JSON.stringify(version)}, rule: 'virtual.host-epoch-missing' }, at: now() }] });
    if (${reserved}) localStorage.setItem('ymcc.bug-report.v1', previous);
    const wait = async (test, label) => {
      const limit = now() + 7000;
      while (!test()) { if (now() >= limit) throw Error(label + ': ' + status()); await sleep(40); }
    };
    setTimeout(async () => {
      try {
        await wait(() => document.querySelector('[data-settings-section=diagnostics]'), 'Settings did not load');
        document.querySelector('[data-settings-section=diagnostics]').click();
        if (${reserved}) {
          await wait(() => document.querySelector('section[aria-label="\u8bca\u65ad\u65e5\u5fd7"]'), 'Diagnostics were not rendered');
          post('ready');
          await sleep(200);
          const error = new Error('reserved fixture');
          dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
          offset = 48 * hour;
          for (const event of ['pageshow', 'online']) dispatchEvent(new Event(event));
          await sleep(500);
          if (card() || localStorage.getItem('ymcc.bug-report.v1') !== previous) throw Error('Reserved reporting was mounted or touched queued data');
          post('pass');
          return;
        }
        await wait(() => card()?.querySelector('[role=switch]:not([disabled])'), 'Settings were not confirmed');
        const controls = card().querySelector('.bug-report-controls');
        if (card().previousElementSibling?.getAttribute('aria-label') !== '\u8bca\u65ad\u65e5\u5fd7' ||
            controls.children.length !== 3 || controls.querySelector('[role=switch]').getAttribute('aria-checked') !== 'true' ||
            !controls.querySelector('.dd-trigger')?.textContent.includes('24')) throw Error('Incorrect settings defaults or location');
        post('ready');
        await wait(() => queued().pending?.some(row => row.report.rule === 'virtual.host-epoch-missing'), 'No report from real WebView message');
        if (${!realIssue}) {
          const error = new Error('fixture private stack and message');
          dispatchEvent(new ErrorEvent('error', { error, message: error.message, filename: 'file:///private-fixture/path' }));
          await wait(() => queued().pending?.some(row => row.report.rule === 'runtime.window-error'), 'Actual window error capture missing');
        }
        offset = 23 * hour;
        dispatchEvent(new Event('pageshow'));
        await sleep(450);
        if (!queued().pending?.some(row => row.report.rule === 'virtual.host-epoch-missing')) throw Error('Early automatic receipt');
        offset = 24 * hour + 3000;
        await new Promise(resolve => {
          const advance = event => {
            if (event.data?.fixture !== 'advance') return;
            chrome.webview.removeEventListener('message', advance);
            resolve();
          };
          chrome.webview.addEventListener('message', advance);
          post('advance');
        });
        dispatchEvent(new Event('pageshow'));
        if (${viaEdge}) {
          await wait(() => queued().retryAt > Date.now(), 'The failed edge request did not schedule a retry');
          let state = queued();
          const key = r => [r.build, r.rule, r.route ?? '', r.model ?? ''].join('|');
          if (state.ack.length || JSON.stringify(state.pending.map(row => key(row.report)).sort()) !== JSON.stringify(expectedKeys))
            throw Error('The failed request lost or acknowledged a queued report');
          offset = state.retryAt - now() - 5 * 60_000;
          dispatchEvent(new Event('pageshow'));
          await sleep(350);
          state = queued();
          if (state.ack.length || state.pending.length !== ${reportKeys.length}) throw Error('The client retried before its backoff ended');
          offset = state.retryAt - now() + 3000;
          dispatchEvent(new Event('pageshow'));
        }
        await wait(() => status().includes('GitHub #${issue}'), 'No credential-free HTTPS receipt');
        const ack = queued().ack.map(row => row.key).sort();
        if (queued().pending.length !== 0 || JSON.stringify(ack) !== JSON.stringify(expectedKeys))
          throw Error('Receipt did not retire exactly the intended reports');
        post('pass');
      } catch (error) { post('fail', error.message); }
    }, 0);
  })();`, { flag: 'wx' });
  await mkdir(join(root, 'web')); // Never let Vite empty a pre-existing web directory.
  process.env.VITE_YMCC_BUG_RELAY = endpoint;
  process.env.YEMAN_BUILD_WEB_DIR = join(root, 'web');
  const versionRoot = join(root, 'version-input');
  await mkdir(join(versionRoot, 'scripts'), { recursive: true });
  for (const file of ['version.json', 'package.json', 'scripts/write-version.mjs']) await copyFile(source(file), join(versionRoot, file));
  const generator = spawnSync(process.execPath, [join(versionRoot, 'scripts/write-version.mjs')], { windowsHide: true, encoding: 'utf8' });
  assert.equal(generator.status, 0, `Version generator failed: ${generator.stderr}`);
  const versionSource = await readFile(join(versionRoot, 'src/version.ts'), 'utf8');
  await build({ mode: 'production', logLevel: 'error', plugins: [{ name: 'ymcc-fixture-build-version',
    transform(_source, id) {
      const path = id.replaceAll('\\', '/');
      if (path.endsWith('/src/version.ts')) return versionSource;
      if (!reserved && path.endsWith('/src/bug-report/availability.ts')) return 'export const BUG_REPORTING_AVAILABLE = true;';
    },
  }] });
  if (reserved) {
    const assets = join(root, 'web', 'assets');
    for (const name of await readdir(assets)) {
      if (!name.endsWith('.js')) continue;
      const js = await readFile(join(assets, name), 'utf8');
      for (const marker of [endpoint, '/v1/bug-reports', 'ymcc.bug-report.v1', 'bug-report-title']) {
        assert.ok(!js.includes(marker), 'Reserved reporting code leaked into ' + name);
      }
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^WEBVIEW2_/i.test(key)));
    const worker = spawn(join(root, 'webview-https.exe'), [root], { env, stdio: 'inherit', windowsHide: true });
    const [exit, signal] = await once(worker, 'exit');
    assert.equal(exit, 0, 'Reserved WebView test failed: ' + (exit ?? signal));
    assert.deepEqual(calls, [], 'No report transport request is allowed');
    assert.deepEqual(submissions, [], 'No report may be published');
    console.log('BUG_REPORT_RESERVE_PASS: diagnostics visible, upload UI absent, old queue unchanged, no requests');
  } else {
  const gate = spawn('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $zipPath = Join-Path $env:YMCC_TEST_ROOT 'web-fixture.zip'
    $webDir = Join-Path $env:YMCC_TEST_ROOT 'web'
    $archive = [IO.Compression.ZipFile]::Open($zipPath, [IO.Compression.ZipArchiveMode]::Create)
    try {
      [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $webDir 'index.html'), 'YeManCC/index.html')
      $entry = @(Get-ChildItem -LiteralPath (Join-Path $webDir 'assets') -Filter 'main-*.js')
      if ($entry.Count -ne 1) { throw 'Expected a single real Vite entry' }
      [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $entry[0].FullName, ('YeManCC/assets/' + $entry[0].Name))
    } finally { $archive.Dispose() }
    $gate = 'tools/bug-report/verify-release.ps1'
    try {
      & $gate -ReleaseZip $zipPath -RelayEndpoint 'https://unrelated.invalid/v1/bug-reports' -BuildVersion $env:YMCC_TEST_VERSION
      throw 'Packaging gate unexpectedly accepted a mismatched endpoint'
    } catch { if ($_.Exception.Message -notlike '*entry does not contain the configured bug report endpoint*') { throw } }
    try {
      & $gate -ReleaseZip $zipPath -RelayEndpoint $env:YMCC_TEST_ENDPOINT -BuildVersion '999.999.9999' 2>&1 | Out-Null
      throw 'Packaging gate unexpectedly accepted an unadmitted build'
    } catch { if ($_.Exception.Message -ne 'Bug report relay release probe failed.') { throw } }
    & $gate -ReleaseZip $zipPath -RelayEndpoint $env:YMCC_TEST_ENDPOINT -BuildVersion $env:YMCC_TEST_VERSION
  `], { env: { ...process.env, NODE_EXTRA_CA_CERTS: join(root, 'leaf.pem'), YMCC_TEST_ROOT: root,
    YMCC_TEST_ENDPOINT: endpoint, YMCC_TEST_VERSION: version }, stdio: 'inherit', windowsHide: true });
  const [gateExit] = await once(gate, 'exit');
  assert.equal(gateExit, 0, 'Package and release deployment verification failed');
  assert.deepEqual(submissions, [], 'The release probe never reaches GitHub publishing');
  assert.deepEqual(githubReads, realIssue ? [virtualReport] : []);
  assert.deepEqual(calls.map(call => call.method), ['OPTIONS', 'OPTIONS', 'OPTIONS', 'POST']);
  calls.length = 0;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^WEBVIEW2_/i.test(key)));
  const worker = spawn(join(root, 'webview-https.exe'), [root], { env, stdio: 'inherit', windowsHide: true });
  const [exit, signal] = await once(worker, 'exit');
  assert.equal(exit, 0, `WebView fixture exited with ${exit ?? signal}; TLS requests: ${JSON.stringify(calls)}; validated submissions: ${JSON.stringify(submissions)}`);
  assert.deepEqual(submissions, [expected]);
  assert.deepEqual(githubReads, realIssue ? [virtualReport, virtualReport] : []);
  const methods = calls.map(call => call.method);
  if (viaEdge) {
    assert.equal(drops, 1);
    assert.ok([['OPTIONS', 'POST', 'POST'], ['OPTIONS', 'POST', 'OPTIONS', 'POST']]
      .some(sequence => JSON.stringify(sequence) === JSON.stringify(methods)), `unexpected edge requests: ${JSON.stringify(calls)}`);
    await edge.stop();
    const access = edge.log().trim().split(/\r?\n/).map(line => JSON.parse(line))
      .filter(record => record.logger?.startsWith('http.log.access')).map(record => record.request?.uri);
    assert.deepEqual(access, ['/fixture-not-a-report'], 'Access logging must be enabled but skip report requests');
    console.log('CADDY_EDGE_RETRY_PASS, one upstream disconnect, preserved queue, one confirmed submission');
  } else assert.deepEqual(methods, ['OPTIONS', 'POST']);
  assert.deepEqual(calls, methods.map(method => ({ method, origin: 'https://app.localhost', cookie: false, authorization: false, crossedBoundary: true })));
  console.log(`PASS production Vite ${version}, main app.localhost, 24h credential-free HTTPS POST, ${realIssue ? `public GitHub #${realIssue} read twice, no GitHub writes` : `synthetic receipt ${issue} for virtual and runtime faults`}`);
  }
} finally {
  await edge?.stop();
  server.closeAllConnections();
  await new Promise(resolveClose => server.close(resolveClose));
}
