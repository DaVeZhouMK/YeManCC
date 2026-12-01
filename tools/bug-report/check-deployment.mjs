import { pathToFileURL } from 'node:url';
import { parseRelayEndpoint } from '../../src/bug-report/endpoint.mjs';
import { readPublicReport } from './read-issue.mjs';
import { isIssueNumber, isReportBuild, reportKey } from './relay.mjs';

const appOrigin = 'https://app.localhost';
const format = value => JSON.stringify(value);

export async function checkDeployment(endpoint, { issue, probeBuild, fetcher = fetch, loadReport = readPublicReport } = {}) {
  const url = parseRelayEndpoint(endpoint);
  if (!url) {
    throw new Error('Enter the project HTTPS /v1/bug-reports URL (no credentials, query parameters, or public download mirrors).');
  }
  if (probeBuild !== undefined && !isReportBuild(probeBuild)) throw new Error('Invalid YMCC build to probe.');
  if (issue !== undefined && !isIssueNumber(issue)) throw new Error('A numeric existing issue number is required.');
  const request = (method, origin = appOrigin, body, extraHeaders = {}) => fetcher(url, { method, redirect: 'error', credentials: 'omit',
    signal: AbortSignal.timeout(12_000), headers: { Origin: origin, ...(method === 'OPTIONS' ? {
      'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type',
    } : { 'Content-Type': 'application/json' }), ...extraHeaders }, ...(body === undefined ? {} : { body: format(body) }) });
  const cors = await request('OPTIONS', appOrigin, undefined, probeBuild ? { 'X-YMCC-Probe-Build': probeBuild } : {});
  if (cors.status !== 204 || cors.headers.get('Access-Control-Allow-Origin') !== appOrigin ||
      !cors.headers.get('Access-Control-Allow-Methods')?.split(',').some(s => s.trim() === 'POST') ||
      !cors.headers.get('Access-Control-Allow-Headers')?.split(',').some(s => s.trim().toLowerCase() === 'content-type') ||
      cors.headers.get('Access-Control-Allow-Credentials') !== null) throw new Error('WebView CORS preflight does not match the production contract.');
  if (probeBuild && cors.headers.get('X-YMCC-Admitted-Build') !== probeBuild) throw new Error(`Relay has not confirmed admission for YMCC ${probeBuild}.`);
  const foreign = await request('OPTIONS', 'https://example.invalid');
  if (foreign.status !== 403 || foreign.headers.has('Access-Control-Allow-Origin')) throw new Error('Unexpected origin received an allowed preflight.');
  const rejected = await request('POST', appOrigin, { schema: 1, reports: [], unexpected: true });
  if (rejected.status !== 400 || rejected.headers.get('Access-Control-Allow-Origin') !== appOrigin || (await rejected.json()).error !== 'schema') {
    throw new Error('The deployment did not reject a nonconforming report as expected.');
  }
  if (issue !== undefined) {
    const report = await loadReport(issue);
    const key = reportKey(report);
    for (let i = 0; i < 2; i++) {
      const replay = await request('POST', appOrigin, { schema: 1, reports: [report], verifyExistingIssue: issue });
      if (replay.status !== 200 || replay.headers.get('Access-Control-Allow-Origin') !== appOrigin) throw new Error(`Read-only replay ${i + 1} of existing issue #${issue} failed (HTTP ${replay.status}).`);
      const receipt = await replay.json();
      if (receipt.schema !== 1 || receipt.verification !== 'existing-issue' || receipt.results?.length !== 1 || receipt.results[0]?.key !== key || receipt.results[0]?.issue !== issue) {
        throw new Error(`Read-only replay ${i + 1} did not confirm existing issue #${issue}.`);
      }
    }
  }
  return { transportAndSchema: true, ...(probeBuild ? { admittedBuild: probeBuild } : {}), existingIssue: issue ?? null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , url, ...args] = process.argv;
  const usage = 'Usage: node tools/bug-report/check-deployment.mjs <https-endpoint> [--require-build <version>] [--replay-existing-issue <number>]';
  const options = {};
  if (!url || args.length % 2) throw new Error(usage);
  for (let i = 0; i < args.length; i += 2) {
    const [flag, value] = args.slice(i, i + 2);
    if (flag === '--require-build' && isReportBuild(value) && options.probeBuild === undefined) options.probeBuild = value;
    else if (flag === '--replay-existing-issue' && /^[1-9]\d*$/.test(value) && isIssueNumber(Number(value)) && options.issue === undefined) options.issue = Number(value);
    else throw new Error(usage);
  }
  console.log(format(await checkDeployment(url, options)));
}
