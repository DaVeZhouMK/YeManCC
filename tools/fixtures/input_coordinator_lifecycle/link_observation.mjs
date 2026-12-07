import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function observeBuildStages(log) {
  const names = ['fixture-tu', 'dsu-tu', 'steam-recovery-tu', 'link'];
  const markers = log.split(/\r?\n/).filter(row => row.startsWith('YMCC_BUILD_STAGE '));
  const stages = [];
  for (const [i, row] of markers.entries()) {
    const m = /^YMCC_BUILD_STAGE (\S+) (START|END)\s+(\d{1,2}):(\d{2}):(\d{2})[.,](\d{2})(?:\s+(-?\d+))?\s*$/.exec(row);
    const end = i % 2 === 1;
    if (!m || m[1] !== names[i >> 1] || m[2] !== (end ? 'END' : 'START') ||
        end !== (m[7] !== undefined) || (end && !Number.isSafeInteger(+m[7])) ||
        +m[3] > 23 || +m[4] > 59 || +m[5] > 59) break;
    const tick = ((+m[3] * 60 + +m[4]) * 60 + +m[5]) * 1000 + +m[6] * 10;
    if (!end) stages.push({ name: m[1], startTickMs: tick });
    else {
      Object.assign(stages.at(-1), { elapsedMs: (tick - stages.at(-1).startTickMs + 86400000) % 86400000, exitCode: +m[7] });
      if (+m[7] !== 0) break;
    }
  }
  return { status: markers.length === 8 && stages.length === 4 && stages.every(stage => stage.exitCode !== undefined) ? 'OBSERVED' : 'INCOMPLETE', stages };
}

// Observed search candidates, not a complete set of linker inputs or reuse authority.
export function observeLinkLibraries(log, read = fs.readFileSync) {
  const paths = new Map();
  let searchRows = 0;
  for (const [, raw] of log.matchAll(/^\s*Searching ([^\r\n]+\.lib):\s*$/gim)) {
    searchRows++;
    if (!/^[a-z]:[\\/]/i.test(raw)) return { status: 'UNRESOLVED_LIBRARY_PATH', searchRows, cacheAuthority: false };
    const full = path.win32.normalize(raw);
    if (!paths.has(full.toLowerCase())) paths.set(full.toLowerCase(), full);
  }
  const libraries = [...paths.values()].map(file => {
    try {
      const bytes = read(file);
      return { path: file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    } catch (error) {
      return { path: file, readError: error.code ?? 'READ_FAILED' };
    }
  });
  return { status: libraries.length && libraries.every(row => row.sha256) ? 'OBSERVED_POST_BUILD_ONLY' : 'OBSERVATION_INCOMPLETE',
    searchRows, libraries, cacheAuthority: false };
}
