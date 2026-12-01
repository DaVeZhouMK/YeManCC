import { createGithubIssueVerifier, createGithubQueue, githubApiFromEnv, isReportBuild, makeServer, verifyGithubApp } from './relay.mjs';

const args = process.argv.slice(2);
const checkOnly = args.length === 1 && args[0] === '--check-config';
if (args.length && !checkOnly) throw new Error('Usage: node tools/bug-report/serve.mjs [--check-config]');
const env = process.env;
if (checkOnly && env.YMCC_RELAY_LOCAL_TEST === '1') throw new Error('Production configuration checks do not accept local test credentials.');
const allowedBuilds = new Set((env.YMCC_REPORT_ALLOWED_BUILDS ?? '').split(',').map(v => v.trim()).filter(Boolean));
if (!allowedBuilds.size || ![...allowedBuilds].every(isReportBuild)) throw new Error('Set YMCC_REPORT_ALLOWED_BUILDS to a comma-separated build allowlist.');
const port = Number(env.PORT || 8788);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid relay port.');
const devOrigin = env.YMCC_RELAY_LOCAL_TEST === '1' && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(env.YMCC_RELAY_DEV_ORIGIN ?? '') ? env.YMCC_RELAY_DEV_ORIGIN : undefined;
const github = await githubApiFromEnv(env);
await verifyGithubApp(github);
if (checkOnly) console.log(JSON.stringify({ configurationVerified: true, allowedBuilds: [...allowedBuilds], listening: false }));
else makeServer({ publish: createGithubQueue(github), verifyIssue: createGithubIssueVerifier(github), allowedBuilds, devOrigin }).listen(port, '127.0.0.1', () => {
  console.log(`YeManCC bug relay listening on 127.0.0.1:${port}`);
});
