import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const sha = b => createHash('sha256').update(b).digest('hex').toUpperCase();
const read = path => {
  const bytes = readFileSync(path);
  return { sha: sha(bytes), value: JSON.parse(bytes.toString().replace(/^\uFEFF/, '')) };
};
const [tracePath, ...reportPaths] = process.argv.slice(2);
assert.ok(tracePath && reportPaths.length && reportPaths.length <= 8,
  'Usage: node Measure-WebViewPeakResources.mjs BROWSER-TRACE.json ROLE-STACKS.json [ADDITIONAL-ROLE-STACKS.json ...]');
const { sha: traceSha, value: trace } = read(tracePath);
assert.equal(trace.metadata['clock-domain'], 'WIN_QPC');
const reports = reportPaths.map(read);
assert.equal(new Set(reports.map(r => r.sha)).size, reports.length, 'Duplicate role report');
const anchor = reports[0].value;
for (const { value: r } of reports) {
  assert.equal(r.traceSha256, traceSha);
  assert.match(r.etlSha256, /^[0-9a-f]{64}$/i);
  assert.match(r.fieldSha256, /^[0-9a-f]{64}$/i);
  for (const k of ['etlSha256', 'fieldSha256', 'host', 'browser', 'observations', 'appearanceWindowQualified']) assert.deepEqual(r[k], anchor[k]);
  assert.deepEqual(r.windows.map(w => w.widthMs), [10, 25, 100]);
  for (const w of r.windows) {
    assert.ok(Number.isSafeInteger(w.from) && Number.isSafeInteger(w.to) && w.to - w.from === w.widthMs * 10_000);
  }
}
const data = event => event.args?.data;
const tick = e => Math.round(e.ts * 10);
const add = (map,k,v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
const local = 'https://app.localhost';
const pages = anchor.observations.filter(o => o.pages.length === 1).map(o => {
  const p = o.process;
  assert.equal(p.Parent, anchor.browser.Pid);
  const within = trace.traceEvents.filter(e => e.pid === p.Pid && Number.isFinite(e.ts) && p.start <= tick(e) && tick(e) < p.end);
  const [page] = o.pages;
  const commits = within.filter(e => e.name === 'CommitLoad' && data(e)?.isOutermostMainFrame && tick(e) === page.qpc &&
    data(e)?.url?.split(/[?#]/,1)[0] === page.page);
  assert.equal(commits.length, 1);
  const [commit] = commits;
  const terminal = new Map(), parse = new Map(), counts = new Map();
  const sends = within.filter(e => e.name === 'ResourceSendRequest');
  for (const e of sends) counts.set(data(e)?.requestId, (counts.get(data(e)?.requestId) ?? 0) + 1);
  for (const e of within) {
    const id = data(e)?.requestId;
    if (typeof id !== 'string' || !id) continue;
    if (e.name === 'ResourceFinish') add(terminal,id,e);
    if (e.name === 'v8.parseOnBackground' && e.ph === 'X') add(parse,id,e);
  }
  const resources = sends.flatMap(e => {
    const {url, frame, requestId, resourceType} = data(e) ?? {};
    if (e.tid !== commit.tid || frame !== data(commit).frame || tick(e) < tick(commit)) return [];
    if (typeof url !== 'string' || !url.startsWith(local + '/assets/')) return [];
    const u = new URL(url);
    if (u.origin !== local || !/^\/assets\/[A-Za-z0-9_.-]+$/.test(u.pathname) || u.search || u.hash) return [];
    const ends = terminal.get(requestId) ?? [];
    const parsers = parse.get(requestId) ?? [];
    const unique = typeof requestId === 'string' && requestId && counts.get(requestId) === 1;
    const end = unique && ends.length === 1 && tick(ends[0]) >= tick(e) && ends[0].tid === e.tid ? ends[0] : null;
    const parser = unique && resourceType === 'Script' && parsers.length === 1 && data(parsers[0]).url === url &&
      tick(parsers[0]) >= tick(e) && Number.isFinite(parsers[0].dur) && parsers[0].dur > 0 &&
      tick(parsers[0]) + Math.round(parsers[0].dur * 10) <= p.end ? parsers[0] : null;
    return [{ asset:u.pathname, resourceType, requestId, sendQpc:tick(e), endQpc:end ? tick(end) : null,
      completion:!end ? 'UNBOUND' : data(end).didFail === false ? 'SUCCESS' : data(end).didFail === true ? 'FAILURE' : 'UNKNOWN',
      decodedBytes:end && data(end).didFail === false ? data(end).decodedBodyLength ?? null : null,
      parser:parser && {start:tick(parser), end:tick(parser) + Math.round(parser.dur*10), tid:parser.tid} }];
  });
  return {pid:p.Pid, birthQpc:p.start, processKey:p.key, role:o.role, page:page.page, commitQpc:page.qpc, resources};
});
const inside = (tick,w) => w.from <= tick && tick < w.to;
const overlap = (i,w) => i.start < w.to && w.from < i.end;
const classifyPage = (w, p) => {
  const owners = w.rendererTiming.filter(x => x.pid === p.pid && x.birthQpc === p.birthQpc && x.processKey === p.processKey);
  assert.equal(owners.length,1);
  const [owner] = owners;
  assert.equal(owner.roleBoundByTraceEnd,p.role);
  assert.equal(owner.commitQpc,p.commitQpc);
  const sent = p.resources.filter(x => inside(x.sendQpc,w));
  const parsed = p.resources.filter(x => x.parser && overlap(x.parser,w));
  return {pid:p.pid,role:p.role,cpuMs:owner.cpuMs,phaseCpu:owner.cpuSplit ?? null,
    scriptsSent:sent.filter(x=>x.resourceType==='Script').map(x=>x.asset),
    stylesSent:sent.filter(x=>x.resourceType==='Stylesheet').map(x=>x.asset),
    parsersOverlapping:parsed.map(x=>x.asset), sends:sent.length, distinctAssetsSent:new Set(sent.map(x=>x.asset)).size};
};
const shared = [...new Set(pages.flatMap(p => p.resources.filter(r=>r.parser).map(r=>r.asset)))].sort().flatMap(asset=>{
  const copies = pages.flatMap(p=>p.resources.filter(r=>r.asset===asset&&r.parser)
    .map(r=>({pid:p.pid,birthQpc:p.birthQpc,processKey:p.processKey,role:p.role,...r})));
  return new Set(copies.map(rendererKey)).size > 1 ? [{asset,copies}] : [];
});
function rendererKey(r) { return `${r.pid}:${r.birthQpc}:${r.processKey}`; }
const classify = w => ({ widthMs:w.widthMs, from:w.from, to:w.to, treeCpuMs:w.cpuMs,
  pages:pages.map(p=>classifyPage(w,p)),
  sharedParsersOverlapping:shared.flatMap(({asset,copies})=>{
    const active = copies.filter(r=>overlap(r.parser,w));
    return new Set(active.map(rendererKey)).size > 1 ? [{asset,copies:active}] : [];
  }) });
console.log(JSON.stringify({scope:'One recording only; browser trace request and parser intervals are not measured CPU or causal attribution',
  traceSha, etlSha:anchor.etlSha256, appearanceWindowQualified:anchor.appearanceWindowQualified, pages, shared,
  reports:reports.map(({sha, value})=>({sha, windows:value.windows.map(classify)}))},null,2));
