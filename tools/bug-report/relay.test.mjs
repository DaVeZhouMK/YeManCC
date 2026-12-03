import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseRelayEndpoint } from '../../src/bug-report/endpoint.mjs';
import { createGithubIssueVerifier, createGithubQueue, decode, githubApiFromEnv, issueFor, makeServer, reportKey, verifyGithubApp } from './relay.mjs';
import { checkDeployment } from './check-deployment.mjs';
import rules from '../../src/bug-report/rules.json' with { type: 'json' };

const builds = new Set(['0.0.44']);
const report = { build: '0.0.44', rule: 'virtual.host-epoch-missing' };
const body = { schema: 1, reports: [report] };
const replay = { ...body, verifyExistingIssue: 13 };

test('wire allows fixed diagnostics only, including all four areas', () => {
  assert.deepEqual(new Set(Object.values(rules).map(rule => rule.area)), new Set(['virtual-gamepad', 'fan-adaptation', 'capability-library', 'runtime']));
  const modelRules = new Set(['fan.adapter-unsupported', 'fan.adapter-admission-failed', 'fan.curve-write-failed',
    'capability.fan-declaration-conflict', 'capability.tdp-adapter-unavailable', 'capability.charge-adapter-failed']);
  const routeRules = new Set(['runtime.vue-error', 'runtime.window-error', 'runtime.unhandled-rejection']);
  for (const rule of Object.keys(rules)) {
    const plain = { ...report, rule };
    const decodeRow = row => decode({ schema: 1, reports: [row] }, builds);
    const withModel = { ...plain, model: 'gpd-win5' };
    const withRoute = { ...plain, route: 'settings' };
    assert.deepEqual(decodeRow(plain), [plain], rule);
    assert.deepEqual(decodeRow(withModel), modelRules.has(rule) ? [withModel] : undefined, `${rule}: model`);
    assert.deepEqual(decodeRow(withRoute), routeRules.has(rule) ? [withRoute] : undefined, `${rule}: route`);
    assert.equal(decodeRow({ ...withModel, ...withRoute }), undefined, `${rule}: both`);
  }
  assert.equal(decode({ schema: 1, reports: [{ ...report, rule: 'fan.adapter-unsupported', model: 'PrivateSerial' }] }, builds), undefined);
  assert.equal(decode({ schema: 1, reports: [{ ...report, rule: 'runtime.vue-error', route: 'settings?account=test' }] }, builds), undefined);
  for (const extra of [{ token: 'private' }, { stack: 'C:\\Users\\test' }, { route: '/settings?account=test' }, { model: 'PC-unique' },
    { rule: '__proto__' }, { build: '0.0.45' }, { model: null }, { path: 'C:\\Users\\test' }]) {
    assert.equal(decode({ schema: 1, reports: [{ ...report, ...extra }] }, builds), undefined);
  }
  assert.equal(decode({ ...body, account: 'private' }, builds), undefined);
  assert.equal(decode({ ...body, reports: [report, report] }, builds), undefined);
  assert.equal(decode({ ...body, reports: [] }, builds), undefined);
  assert.equal(decode(replay, builds), undefined, 'The shipping schema of older relays rejects the read-only envelope.');
});

test('relay policy, dedup across parallel requests and fresh process, public receipt', async () => {
  let labelled = false;
  const stored = [];
  const api = async (path, method = 'GET', request) => {
    if (path.includes('/issues?')) return stored;
    if (path.endsWith('/labels/ymcc-auto-report')) {
      if (!labelled) throw Object.assign(new Error('not found'), { status: 404 });
      return {};
    }
    if (path.endsWith('/labels') && method === 'POST') { labelled = true; return {}; }
    assert.equal(path, '/repos/DaVeZhouMK/YeManCC/issues');
    assert.equal(method, 'POST');
    const issue = { ...request, number: 101 + stored.length };
    stored.push(issue);
    return issue;
  };
  const queue = createGithubQueue(api);
  const server = makeServer({ publish: queue, allowedBuilds: builds });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/bug-reports`;
    const headers = { Origin: 'https://app.localhost', 'Content-Type': 'application/json' };
    const post = (data, override) => fetch(url, { method: 'POST', headers: { ...headers, ...override }, body: JSON.stringify(data) });
    const preflight = (build, origin = 'https://app.localhost') => fetch(url, { method: 'OPTIONS', headers: {
      Origin: origin, ...(build === undefined ? {} : { 'X-YMCC-Probe-Build': build }),
    } });
    const ordinary = await preflight();
    assert.equal(ordinary.status, 204);
    assert.equal(ordinary.headers.get('access-control-allow-origin'), 'https://app.localhost');
    assert.equal(ordinary.headers.get('x-ymcc-admitted-build'), null);
    assert.equal((await preflight('0.0.44')).headers.get('x-ymcc-admitted-build'), '0.0.44');
    assert.equal((await preflight('0.0.43')).headers.get('x-ymcc-admitted-build'), null);
    assert.equal((await preflight('0.0.44, 0.0.43')).status, 400);
    assert.equal((await preflight('0.0.44', 'https://elsewhere.test')).status, 403);
    assert.equal((await post(body, { Origin: 'https://elsewhere.test' })).status, 403);
    assert.equal((await post(body, { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await post({ ...body, payload: 'x'.repeat(3000) })).status, 413);
    assert.equal((await post({ ...body, payload: 'C:\\Users\\test' })).status, 400);
    assert.equal((await post({ ...body, reports: [report, { ...report, rule: 'fan.adapter-unsupported', route: 'fan' }] })).status, 400);
    assert.equal(stored.length, 0);
    const retired = { ...report, build: '0.0.43' };
    assert.deepEqual(await (await post({ schema: 1, reports: [retired] })).json(),
      { schema: 1, results: [{ key: '0.0.43|virtual.host-epoch-missing||', status: 'unsupported-build' }] });
    assert.equal(stored.length, 0);
    assert.deepEqual(await (await post({ schema: 1, reports: [retired, report] })).json(), { schema: 1, results: [
      { key: '0.0.43|virtual.host-epoch-missing||', status: 'unsupported-build' }, { key: '0.0.44|virtual.host-epoch-missing||', issue: 101 },
    ] });
    const results = await Promise.all([post(body), post(body), post(body)].map(async pending => (await pending).json()));
    assert.deepEqual(results, Array(3).fill({ schema: 1, results: [{ key: '0.0.44|virtual.host-epoch-missing||', issue: 101 }] }));
    assert.equal(stored.length, 1);
    assert.deepEqual(await createGithubQueue(api)([report]), results[0].results);
    assert.equal(stored.length, 1);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('explicit existing-issue verification never invokes the publishing callback', async () => {
  const fixture = { ...issueFor(report), number: 13, labels: [{ name: 'ymcc-auto-report' }] };
  let current = fixture;
  const reads = [];
  let publishCalls = 0;
  const verifyIssue = createGithubIssueVerifier(async (url, method) => {
    reads.push([method, url]);
    assert.equal(method, 'GET');
    if (url.endsWith('/404')) throw Object.assign(new Error('Not found'), { status: 404 });
    if (url.endsWith('/503')) throw Object.assign(new Error('Unavailable'), { status: 503 });
    return current;
  });
  const server = makeServer({ allowedBuilds: builds, verifyIssue, publish: async () => { publishCalls++; throw new Error('Unexpected write'); } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1/bug-reports`;
    const post = data => fetch(url, { method: 'POST', headers: { Origin: 'https://app.localhost', 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const verify = async (data, code, receipt) => {
      const response = await post(data);
      assert.equal(response.status, code);
      assert.deepEqual(await response.json(), receipt);
    };
    await verify({ ...replay, verifyExistingIssue: '13' }, 400, { error: 'schema' });
    await verify({ ...replay, reports: [{ ...report, build: '0.0.43' }] }, 409, { error: 'unsupported-build' });
    assert.deepEqual(reads, []);
    const expected = { schema: 1, verification: 'existing-issue', results: [{ key: reportKey(report), issue: 13 }] };
    await verify(replay, 200, expected);
    await verify(replay, 200, expected);
    await verify({ ...replay, verifyExistingIssue: 14 }, 404, { error: 'existing-issue-not-matched' });
    await verify({ ...replay, verifyExistingIssue: 404 }, 404, { error: 'existing-issue-not-matched' });
    await verify({ ...replay, verifyExistingIssue: 503 }, 503, { error: 'github-unavailable' });
    for (const altered of [{ ...fixture, labels: [] }, { ...fixture, pull_request: {} }, { ...fixture, body: fixture.body.replace(report.rule, 'virtual.transport-fault') }]) {
      current = altered;
      await verify(replay, 404, { error: 'existing-issue-not-matched' });
    }
    assert.deepEqual(reads.map(([, url]) => url), [13, 13, 14, 404, 503, 13, 13, 13].map(id => `/repos/DaVeZhouMK/YeManCC/issues/${id}`));
    assert.equal(publishCalls, 0);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('production startup signs and verifies a repository-restricted GitHub App credential', async t => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = await mkdtemp(join(tmpdir(), 'ymcc-relay-app-test-'));
  const keyFile = join(dir, 'generated-test-key.pem');
  await writeFile(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  t.after(async () => { await unlink(keyFile); await rmdir(dir); });
  const env = { YMCC_GITHUB_APP_ID: '123', YMCC_GITHUB_INSTALLATION_ID: '456', YMCC_GITHUB_KEY_FILE: keyFile };
  const calls = [];
  let mode = 'ok';
  const fetcher = async (url, options) => {
    calls.push(url);
    assert.equal(new URL(url).origin, 'https://api.github.com');
    const auth = options.headers.Authorization;
    if (url.endsWith('/app/installations/456/access_tokens')) {
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), { repositories: ['YeManCC'], permissions: { issues: 'write' } });
      const [header, claims, signature] = auth.replace(/^Bearer /, '').split('.');
      assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'RS256', typ: 'JWT' });
      assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).iss, '123');
      assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${claims}`), createPublicKey(privateKey), Buffer.from(signature, 'base64url')), true);
      const permissions = { issues: 'write', metadata: 'read', ...(mode === 'permission' ? { contents: 'write' } : {}) };
      return Response.json({ token: 'mock-installation-token', expires_at: new Date(Date.now() + 3_600_000).toISOString(), permissions });
    }
    assert.equal(auth, 'Bearer mock-installation-token');
    if (url.endsWith('/installation/repositories?per_page=2')) {
      return Response.json({ total_count: 1, repositories: [{ full_name: mode === 'repository' ? 'other/YeManCC' : 'DaVeZhouMK/YeManCC' }] });
    }
    assert.match(url, /\/repos\/DaVeZhouMK\/YeManCC\/issues\?/);
    return Response.json([]);
  };
  const api = await githubApiFromEnv(env, fetcher);
  await verifyGithubApp(api);
  await verifyGithubApp(api);
  assert.equal(calls.length, 4, 'verified, cached token avoids signing and rechecking scope per issue request');
  mode = 'permission';
  await assert.rejects(verifyGithubApp(await githubApiFromEnv(env, fetcher)), /token-receipt-invalid/);
  mode = 'repository';
  await assert.rejects(verifyGithubApp(await githubApiFromEnv(env, fetcher)), /token-repository-mismatch/);
});

test('deployment config preflight verifies GitHub App scope without listening or writing Issues', async t => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = await mkdtemp(join(tmpdir(), 'ymcc-relay-config-test-'));
  const keyFile = join(dir, 'mock-installation.pem');
  await writeFile(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  t.after(async () => { await unlink(keyFile); await rmdir(dir); });
  const preload = `
    import { Server } from 'node:net';
    Server.prototype.listen = () => { throw new Error('Preflight may not listen'); };
    globalThis.fetch = async (url, options) => {
      if (url === 'https://api.github.com/app/installations/456/access_tokens' && options.method === 'POST') {
        return Response.json({ token: 'mock-installation-token', expires_at: new Date(Date.now() + 3600000).toISOString(), permissions: { issues: 'write' } });
      }
      if (options.method === 'GET' && url === 'https://api.github.com/installation/repositories?per_page=2') {
        return Response.json({ total_count: 1, repositories: [{ full_name: process.env.MOCK_REPOSITORY }] });
      }
      if (options.method === 'GET' && url.startsWith('https://api.github.com/repos/DaVeZhouMK/YeManCC/issues?')) return Response.json([]);
      throw new Error('Network operation outside preflight contract');
    };
  `;
  const app = new URL('./serve.mjs', import.meta.url);
  const source = new URL('.', app);
  const run = (values = {}) => spawnSync(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(preload)}`, './serve.mjs', '--check-config',
  ], { cwd: source, encoding: 'utf8', timeout: 10000, env: {
    ...process.env, NODE_OPTIONS: '', YMCC_RELAY_LOCAL_TEST: '', YMCC_GITHUB_APP_ID: '123', YMCC_GITHUB_INSTALLATION_ID: '456', YMCC_GITHUB_KEY_FILE: keyFile,
    YMCC_REPORT_ALLOWED_BUILDS: '0.0.44,0.0.45', MOCK_REPOSITORY: 'DaVeZhouMK/YeManCC', ...values,
  } });
  const ok = run();
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { configurationVerified: true, allowedBuilds: ['0.0.44', '0.0.45'], listening: false });
  const wrongRepo = run({ MOCK_REPOSITORY: 'other/YeManCC' });
  assert.equal(wrongRepo.status, 1);
  assert.match(wrongRepo.stderr, /github-token-repository-mismatch/);
  const localTest = run({ YMCC_RELAY_LOCAL_TEST: '1' });
  assert.equal(localTest.status, 1);
  assert.match(localTest.stderr, /do not accept local test credentials/);
});

test('deployment probe is non-publishing by default; an explicit replay must match the existing issue', async () => {
  const endpoint = 'https://reports.example.org/v1/bug-reports';
  const requests = [];
  const fetcher = async (url, options) => {
    assert.equal(url.href, endpoint);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    const { Origin: origin } = options.headers;
    const headers = { 'Access-Control-Allow-Origin': origin };
    if (options.method === 'OPTIONS') {
      if (origin !== 'https://app.localhost') return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type',
        ...(options.headers['X-YMCC-Probe-Build'] === '0.0.44' ? { 'X-YMCC-Admitted-Build': '0.0.44' } : {}),
      } });
    }
    const request = JSON.parse(options.body);
    requests.push(request);
    if (!request.reports.length) return Response.json({ error: 'schema' }, { status: 400, headers });
    assert.ok(Object.hasOwn(request, 'verifyExistingIssue'), 'Replay must never send a normal publishable envelope');
    return Response.json({ schema: 1, verification: 'existing-issue', results: [{ key: reportKey(report), issue: 13 }] }, { headers });
  };
  await assert.rejects(checkDeployment(endpoint.replace('https:', 'http:'), { fetcher }), /project HTTPS/);
  assert.deepEqual(await checkDeployment(endpoint, { fetcher }), { transportAndSchema: true, existingIssue: null });
  assert.deepEqual(requests, [{ schema: 1, reports: [], unexpected: true }]);
  await assert.rejects(checkDeployment(endpoint, { fetcher, probeBuild: '0.0.43' }), /not confirmed admission for YMCC 0\.0\.43/);
  await assert.rejects(checkDeployment(endpoint, { fetcher, probeBuild: 'v0.0.44' }), /Invalid YMCC build/);
  assert.equal(requests.length, 1, 'unconfirmed build must not submit any POST');
  assert.deepEqual(await checkDeployment(endpoint, { fetcher, probeBuild: '0.0.44' }), { transportAndSchema: true, admittedBuild: '0.0.44', existingIssue: null });
  assert.deepEqual(requests[1], requests[0]); // The version check did not create a publishable payload.
  assert.deepEqual(await checkDeployment(endpoint, { fetcher, issue: 13, loadReport: async () => report }), { transportAndSchema: true, existingIssue: 13 });
  assert.deepEqual(requests.slice(-2), [replay, replay]);
  await assert.rejects(checkDeployment(endpoint, { fetcher, issue: 14, loadReport: async () => report }), /existing issue #14/);
});

test('the release probe rejects public update mirrors before contacting them', async () => {
  const blocked = ['cdn.gh-proxy.org', 'v6.gh-proxy.org', 'GH-PROXY.ORG.', 'cdn.gh-proxy.org.', 'other.gh-proxy.org'];
  for (const host of blocked) {
    const url = `https://${host}/v1/bug-reports`;
    assert.equal(parseRelayEndpoint(url), undefined, host);
    await assert.rejects(checkDeployment(url, { fetcher: () => assert.fail('A download mirror must never be contacted') }), /project HTTPS/);
  }
  const local = 'http://127.0.0.1:4000/v1/bug-reports';
  assert.equal(parseRelayEndpoint(local), undefined);
  assert.equal(parseRelayEndpoint(local, true)?.href, local);
  assert.equal(parseRelayEndpoint('http://reports.example.org/v1/bug-reports', true), undefined);
  assert.equal(parseRelayEndpoint('https://reports.example.org/v1/bug-reports')?.hostname, 'reports.example.org');
});
