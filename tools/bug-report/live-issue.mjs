import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createGithubQueue, githubApiFromEnv, makeServer } from './relay.mjs';
import { readPublicReport } from './read-issue.mjs';

const report = { build: '0.0.44', rule: 'virtual.host-epoch-missing' };
if (process.argv[2] !== '--publish-confirmed-host-epoch-regression' || process.env.YMCC_RELAY_LOCAL_TEST !== '1') throw new Error('This test creates a real public issue for the verified host-epoch regression.');
const server = makeServer({ publish: createGithubQueue(await githubApiFromEnv(process.env)), allowedBuilds: new Set([report.build]) });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const send = () => fetch(`http://127.0.0.1:${server.address().port}/v1/bug-reports`, {
    method: 'POST', credentials: 'omit', signal: AbortSignal.timeout(35_000),
    headers: { Origin: 'https://app.localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ schema: 1, reports: [report] }),
  });
  const response = await send();
  const receipt = await response.json();
  assert.equal(response.status, 200, JSON.stringify(receipt));
  const issue = receipt.results[0].issue;
  assert.ok(Number.isSafeInteger(issue) && issue > 0);
  console.log(`ISSUE_RECEIPT ${issue}`);
  assert.deepEqual(await readPublicReport(issue), report);
  assert.deepEqual(await (await send()).json(), receipt);
  console.log(`PUBLIC_READBACK_AND_DEDUP_OK ${issue}`);
} finally { server.close(); }
