import { isIssueNumber, reportFromIssue } from './relay.mjs';

export async function readPublicReport(issueNumber) {
  if (!isIssueNumber(issueNumber)) throw new Error('A numeric issue number is required.');
  const url = `https://api.github.com/repos/DaVeZhouMK/YeManCC/issues/${issueNumber}`;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/vnd.github+json' } });
  if (!response.ok) throw new Error(`Issue read failed: HTTP ${response.status}`);
  const report = reportFromIssue(await response.json(), issueNumber);
  if (!report) throw new Error('Issue is not a managed YMCC report with a valid schema and signature.');
  return report;
}
