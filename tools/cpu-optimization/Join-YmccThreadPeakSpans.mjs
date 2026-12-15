// Offline correlation only. Run with same-machine, same-boot receipts.
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

function positive(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return BigInt(value);
  if (typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value)) return BigInt(value);
  return null;
}

export async function joinPeakSpans(report, lines) {
  const pid = positive(report.pid), birth = positive(report.birthFileTime);
  const anchor = positive(report.qpcAnchor), frequency = positive(report.qpcFrequency);
  if (!pid || !birth || !anchor || !frequency || !Array.isArray(report.cycleEvidence?.peak)) {
    throw new Error('Expected a QPC-aligned cycle report from Measure-YmccThreadBuckets');
  }
  const bins = report.cycleEvidence.peak.map(row => {
    const a = positive(row.previousReadBeginQpc), b = positive(row.previousReadEndQpc);
    const c = positive(row.currentReadBeginQpc), d = positive(row.currentReadEndQpc);
    if (!a || !b || !c || !d || a < anchor || b < a || c < b || d <= c || !Array.isArray(row.leadingCycles)) {
      throw new Error('Invalid QPC read brackets');
    }
    const threads = row.leadingCycles.map(thread => {
      const tid = positive(thread.tid), born = positive(thread.birthFileTime);
      if (!tid || !born) throw new Error('Invalid peak thread identity');
      return { tid, born, matches: [] };
    });
    return { a, b, c, d, threads };
  });
  const counts = { malformedLines: 0, otherProcess: 0, rejectedSpans: 0, eligibleSpans: 0 };
  const seen = new Set();
  for await (const line of lines) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { counts.malformedLines++; continue; }
    const ipc = row?.event === 'ipc-worker-peak-span';
    if (!ipc && row?.event !== 'private-inventory-fallback') continue;
    if (positive(row.pid) !== pid || positive(row.writerProcessCreation100ns) !== birth) {
      counts.otherProcess++; continue;
    }
    const tid = positive(row.tid), born = positive(ipc ? row.threadBirthFileTime100ns : row.threadBirth);
    const start = positive(ipc ? row.qpcBegin : row.qpcStart), end = positive(row.qpcEnd);
    const label = ipc ? row.command : row.origin;
    if (!tid || !born || !start || !end || end <= start || positive(row.qpcFrequency) !== frequency ||
        (!ipc && positive(row.processBirth) !== birth) || typeof label !== 'string' || !label || label.length > 256) {
      counts.rejectedSpans++; continue;
    }
    const key = JSON.stringify([row.event, label, `${tid}`, `${born}`, `${start}`, `${end}`]);
    if (seen.has(key)) continue;
    seen.add(key);
    counts.eligibleSpans++;
    for (const bin of bins) {
      if (start >= bin.d || end <= bin.a) continue;
      const thread = bin.threads.find(t => t.tid === tid && t.born === born);
      if (!thread) continue;
      thread.matches.push({ event: row.event, label, qpcStart: `${start}`, qpcEnd: `${end}`,
        overlapsBetweenReadBatches: start < bin.c && end > bin.b && bin.b < bin.c });
    }
  }
  return { pid: `${pid}`, birthFileTime: `${birth}`, qpcFrequency: `${frequency}`, counts,
    scope: 'Overlap only; no call-stack or causal attribution. Unmatched work remains unknown.',
    bins: bins.map(bin => ({ previousReadBeginQpc: `${bin.a}`, previousReadEndQpc: `${bin.b}`,
      currentReadBeginQpc: `${bin.c}`, currentReadEndQpc: `${bin.d}`,
      threads: bin.threads.map(t => ({ tid: `${t.tid}`, birthFileTime: `${t.born}`, overlaps: t.matches })) })) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [reportFile, ...logs] = process.argv.slice(2);
  if (!reportFile || !logs.length) throw new Error('Usage: Join-YmccThreadPeakSpans.mjs <cycle-report.json|-> <lifecycle.jsonl> [...]');
  async function* lines() {
    for (const log of logs) yield* createInterface({ input: createReadStream(log, 'utf8'), crlfDelay: Infinity });
  }
  let reportText;
  if (reportFile === '-') {
    process.stdin.setEncoding('utf8');
    reportText = '';
    for await (const chunk of process.stdin) reportText += chunk;
  } else {
    reportText = await readFile(reportFile, 'utf8');
  }
  console.log(JSON.stringify(await joinPeakSpans(JSON.parse(reportText), lines()), null, 2));
}
