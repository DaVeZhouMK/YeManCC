import { createHash, createSign } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import rules from '../../src/bug-report/rules.json' with { type: 'json' };
import wire from '../../src/bug-report/wire-values.json' with { type: 'json' };

const repository = '/repos/DaVeZhouMK/YeManCC';
const label = 'ymcc-auto-report';
const endpoint = '/v1/bug-reports';
const productionOrigin = 'https://app.localhost';
const version = /^\d{1,3}\.\d{1,3}\.\d{1,4}$/;
export const isReportBuild = value => typeof value === 'string' && version.test(value);
export const isIssueNumber = value => Number.isSafeInteger(value) && value > 0;
const MAX_BODY = 2048;
const json = value => JSON.stringify(value);
export const reportKey = r => [r.build, r.rule, r.route ?? '', r.model ?? ''].join('|');
const markerFor = r => `<!-- ymcc-report-v1:${createHash('sha256').update(reportKey(r)).digest('hex')} -->`;
const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
const only = (value, keys) => Object.keys(value).every(k => keys.includes(k));

export function decode(value, allowedBuilds) {
  if (!object(value) || value.schema !== 1 || !only(value, ['schema', 'reports']) || !Array.isArray(value.reports) || !value.reports.length || value.reports.length > 4) return;
  const reports = [];
  const keys = new Set();
  for (const r of value.reports) {
    if (!object(r) || !only(r, ['build', 'rule', 'route', 'model']) || !isReportBuild(r.build) ||
        (allowedBuilds && !allowedBuilds.has(r.build)) || typeof r.rule !== 'string' || !Object.hasOwn(rules, r.rule)) return;
    const context = rules[r.rule].context;
    if ((Object.hasOwn(r, 'route') && (context !== 'route' || !wire.routes.includes(r.route))) ||
        (Object.hasOwn(r, 'model') && (context !== 'model' || !wire.models.includes(r.model)))) return;
    const row = { build: r.build, rule: r.rule, ...(r.route ? { route: r.route } : {}), ...(r.model ? { model: r.model } : {}) };
    const key = reportKey(row);
    if (keys.has(key)) return;
    keys.add(key);
    reports.push(row);
  }
  return reports;
}

export function issueFor(report) {
  const rule = rules[report.rule];
  return {
    title: `[YMCC ${report.build}] ${report.rule}${report.model ? ` (${report.model})` : ''}`,
    body: [markerFor(report), 'YMCC minimal diagnostic report', '', rule.summary, '',
      'The report identifies an observed signature, not a diagnosis or hardware certification.', '',
      '```json', json({ schema: 1, reports: [report] }), '```', '', `Fixture key: \`${rule.fixture}\``].join('\n'), labels: [label],
  };
}

export function reportFromIssue(issue, number) {
  if (!isIssueNumber(number) || !object(issue) || issue.number !== number || Object.hasOwn(issue, 'pull_request') ||
      !Array.isArray(issue.labels) || !issue.labels.some(row => row?.name === label) || typeof issue.body !== 'string') return;
  const block = /^```json\n([^\n]{1,1024})\n```$/m.exec(issue.body)?.[1];
  if (!block) return;
  let payload;
  try { payload = JSON.parse(block); } catch { return; }
  const reports = decode(payload);
  if (reports?.length === 1 && issue.body.startsWith(markerFor(reports[0]) + '\n')) return reports[0];
}

export function createGithubIssueVerifier(api) {
  return async (report, number) => {
    if (!isIssueNumber(number)) return false;
    try {
      const issue = await api(`${repository}/issues/${number}`, 'GET');
      const existing = reportFromIssue(issue, number);
      return !!existing && reportKey(existing) === reportKey(report);
    } catch (error) {
      if (error.status === 404 || error.status === 410) return false;
      throw error;
    }
  };
}

export function createGithubQueue(api, now = Date.now) {
  let chain = Promise.resolve();
  let admitted = 0;
  let indexedAt = -Infinity;
  let labelReady = false;
  const recentWrites = [];
  let index = new Map();
  async function rebuild() {
    const fresh = new Map();
    for (let page = 1; page <= 20; page++) {
      // Repository issue listing avoids search-index lag after creation.
      const rows = await api(`${repository}/issues?state=all&labels=${label}&per_page=100&page=${page}`);
      for (const row of rows) {
        if (row.pull_request || !Number.isSafeInteger(row.number) || typeof row.body !== 'string') continue;
        const signature = /^<!-- ymcc-report-v1:[a-f0-9]{64} -->/.exec(row.body)?.[0];
        if (signature && !fresh.has(signature)) fresh.set(signature, row.number);
      }
      if (rows.length < 100) { index = fresh; indexedAt = now(); return; }
    }
    throw new Error('issue-index-capacity');
  }
  async function process(reports) {
    if (now() - indexedAt >= 5 * 60_000) await rebuild();
    const writes = [];
    for (const report of reports) {
      const marker = markerFor(report);
      let issue = index.get(marker);
      if (!issue) {
        while (recentWrites.length && now() - recentWrites[0] >= 3_600_000) recentWrites.shift();
        if (recentWrites.length >= 8) throw new RelayBusy();
        if (!labelReady) {
          try { await api(`${repository}/labels/${label}`); }
          catch (error) {
            if (error.status !== 404) throw error;
            try { await api(`${repository}/labels`, 'POST', { name: label, color: '1d76db', description: 'Structured YeManCC application diagnostics' }); }
            catch (createError) { if (createError.status !== 422) throw createError; await api(`${repository}/labels/${label}`); }
          }
          labelReady = true;
        }
        recentWrites.push(now());
        let created;
        try { created = await api(`${repository}/issues`, 'POST', issueFor(report)); }
        catch (error) { indexedAt = -Infinity; throw error; }
        if (!Number.isSafeInteger(created.number) || created.number < 1) { indexedAt = -Infinity; throw new Error('github-invalid-receipt'); }
        issue = created.number;
        index.set(marker, issue);
      }
      writes.push({ key: reportKey(report), issue });
    }
    return writes;
  }
  return reports => {
    if (admitted >= 12) return Promise.reject(new RelayBusy());
    admitted++;
    const next = chain.then(() => process(reports)).finally(() => { admitted--; });
    chain = next.catch(() => {});
    return next;
  };
}

class RelayBusy extends Error {}
class InvalidBody extends Error {}

export function makeServer({ publish, verifyIssue, allowedBuilds, devOrigin, now = Date.now }) {
  let starts = [];
  return createServer({ requestTimeout: 12_000, headersTimeout: 8_000, connectionsCheckingInterval: 2_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const finish = (status, body) => { res.writeHead(status); res.end(body === undefined ? undefined : json(body)); };
    const origin = req.headers.origin;
    if (req.url !== endpoint) { finish(404, { error: 'not-found' }); return; }
    if (origin && origin !== productionOrigin && origin !== devOrigin) { finish(403, { error: 'origin' }); return; }
    if (origin) {
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Origin', origin);
    }
    if (req.method === 'OPTIONS') {
      const probe = req.headers['x-ymcc-probe-build'];
      if (probe !== undefined) {
        if (!isReportBuild(probe)) { finish(400, { error: 'build-probe' }); return; }
        if (allowedBuilds.has(probe)) res.setHeader('X-YMCC-Admitted-Build', probe);
      }
      res.setHeader('Access-Control-Allow-Methods', 'POST');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      finish(204); return;
    }
    if (req.method !== 'POST') { finish(405, { error: 'method' }); return; }
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) { finish(415, { error: 'content-type' }); return; }
    if (Number(req.headers['content-length']) > MAX_BODY) { finish(413, { error: 'size' }); return; }
    const time = now();
    starts = starts.filter(t => time - t < 60_000);
    if (starts.length >= 60) { res.setHeader('Retry-After', '60'); finish(429, { error: 'busy' }); return; }
    starts.push(time);
    try {
      const chunks = [];
      let size = 0;
      // Non-destroying iteration allows the bounded rejection to reach the client.
      for await (const part of req.iterator({ destroyOnReturn: false })) {
        size += part.length;
        if (size > MAX_BODY) { res.setHeader('Connection', 'close'); finish(413, { error: 'size' }); return; }
        chunks.push(part);
      }
      let parsed;
      try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
      catch { throw new InvalidBody(); }
      // An old relay rejects this extra envelope field instead of treating it as a normal upload.
      if (object(parsed) && Object.hasOwn(parsed, 'verifyExistingIssue')) {
        const { verifyExistingIssue: number, ...envelope } = parsed;
        const reports = decode(envelope);
        if (!isIssueNumber(number) || reports?.length !== 1) throw new InvalidBody();
        const [report] = reports;
        if (!allowedBuilds.has(report.build)) { finish(409, { error: 'unsupported-build' }); return; }
        if (!verifyIssue) { finish(503, { error: 'issue-verification-unavailable' }); return; }
        if (!await verifyIssue(report, number)) { finish(404, { error: 'existing-issue-not-matched' }); return; }
        finish(200, { schema: 1, verification: 'existing-issue', results: [{ key: reportKey(report), issue: number }] });
        return;
      }
      const reports = decode(parsed);
      if (!reports) throw new InvalidBody();
      const admitted = reports.filter(report => allowedBuilds.has(report.build));
      const published = new Map((admitted.length ? await publish(admitted) : []).map(result => [result.key, result.issue]));
      const results = reports.map(report => {
        const key = reportKey(report);
        if (!allowedBuilds.has(report.build)) return { key, status: 'unsupported-build' };
        const issue = published.get(key);
        if (!Number.isSafeInteger(issue) || issue < 1) throw new Error('github-incomplete-result');
        return { key, issue };
      });
      finish(200, { schema: 1, results });
    } catch (error) {
      if (error instanceof InvalidBody) finish(400, { error: 'schema' });
      else if (error instanceof RelayBusy) { res.setHeader('Retry-After', '3600'); finish(429, { error: 'busy' }); }
      else finish(503, { error: 'github-unavailable' });
    }
  });
}

export async function githubApiFromEnv(env, fetcher = fetch) {
  const devToken = env.YMCC_RELAY_LOCAL_TEST === '1' ? env.YMCC_GITHUB_TEST_TOKEN : undefined;
  const app = env.YMCC_GITHUB_APP_ID;
  const install = env.YMCC_GITHUB_INSTALLATION_ID;
  const pem = devToken ? undefined : env.YMCC_GITHUB_KEY_FILE && await readFile(env.YMCC_GITHUB_KEY_FILE, 'utf8');
  if (!devToken && (!/^\d+$/.test(app ?? '') || !/^\d+$/.test(install ?? '') || !pem)) throw new Error('Set the GitHub App ID, installation ID and key file.');
  let token;
  let expires = 0;
  async function call(path, method, body, authorization) {
    const result = await fetcher(`https://api.github.com${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${authorization}`, 'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'YeManCC-Bug-Relay', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: json(body) }) });
    if (!result.ok) { await result.body?.cancel(); throw Object.assign(new Error('github-api-rejected'), { status: result.status }); }
    return result.json();
  }
  return async (path, method = 'GET', body) => {
    if (!devToken && Date.now() + 60_000 >= expires) {
      const clock = Math.floor(Date.now() / 1000);
      const b64 = value => Buffer.from(json(value)).toString('base64url');
      const prefix = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: clock - 60, exp: clock + 540, iss: app })}`;
      const jwt = `${prefix}.${createSign('RSA-SHA256').update(prefix).sign(pem, 'base64url')}`;
      const result = await call(`/app/installations/${install}/access_tokens`, 'POST', {
        repositories: ['YeManCC'], permissions: { issues: 'write' },
      }, jwt);
      const expiry = Date.parse(result.expires_at);
      const permissions = result.permissions;
      if (typeof result.token !== 'string' || !result.token || !Number.isFinite(expiry) || expiry <= Date.now() + 60_000 ||
          !object(permissions) || permissions.issues !== 'write' || !only(permissions, ['issues', 'metadata']) ||
          (permissions.metadata !== undefined && permissions.metadata !== 'read')) throw new Error('github-token-receipt-invalid');
      const scope = await call('/installation/repositories?per_page=2', 'GET', undefined, result.token);
      if (scope.total_count !== 1 || !Array.isArray(scope.repositories) || scope.repositories.length !== 1 ||
          scope.repositories[0]?.full_name?.toLowerCase() !== repository.slice('/repos/'.length).toLowerCase()) throw new Error('github-token-repository-mismatch');
      token = result.token;
      expires = expiry;
    }
    return call(path, method, body, devToken ?? token);
  };
}

export async function verifyGithubApp(api) {
  const rows = await api(`${repository}/issues?state=all&labels=${label}&per_page=1`);
  if (!Array.isArray(rows)) throw new Error('github-issues-probe-invalid');
}
