"""Compare the exact LF-complete Back+Y sample bytes retained by supplied ZIPs."""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import zipfile

from log_lane_audit import load_rows, mouse_default_chord_samples
from verify_log_decision_summary import _read_mouse_manifest_writer


MEMBERS = {'input-capture.jsonl', 'input-capture.jsonl.prev'}
MEMBER_LIMIT = 16 * 1024 * 1024
ARCHIVE_LIMIT = 64 * 1024 * 1024


def capture_members(bundle):
    infos = [info for info in bundle.infolist() if not info.is_dir() and info.filename in MEMBERS]
    if any(info.file_size > MEMBER_LIMIT for info in infos) or sum(info.file_size for info in infos) > ARCHIVE_LIMIT:
        raise ValueError('input capture member read budget exceeded')
    occurrences = Counter()
    for info in infos:
        occurrence = occurrences[info.filename]
        occurrences[info.filename] += 1
        raw = bundle.read(info)
        if len(raw) != info.file_size:
            raise ValueError('input capture member length mismatch')
        yield dict(file=info.filename, archiveEntryOccurrence=occurrence, bytes=len(raw),
                   sha256=hashlib.sha256(raw).hexdigest()), raw


def compare(target, peers):
    samples, windows, omitted = Counter(), [], 0
    target_members = []
    with target.open('rb') as stream:
        target_sha = hashlib.file_digest(stream, 'sha256').hexdigest()
        with zipfile.ZipFile(stream) as bundle:
            writer, error = _read_mouse_manifest_writer(bundle)
            if not writer or error:
                raise ValueError(f'target writer unavailable: {error}')
            for member, raw in capture_members(bundle):
                rows, _ = load_rows(raw, compact_quality=True)
                view = mouse_default_chord_samples(raw, rows, writer)
                target_members.append(dict(member, backAndYSetSamplesByWriter=view['backAndYSetSamplesByWriter']))
                omitted += view['sampledWindowsOmitted']
                for window in view['lastSampledWindows']:
                    start, last = window['first']['byteOffset'], window['last']
                    span = raw[start:last['byteOffset'] + last['byteLength']]
                    lines = span.split(b'\n')
                    if lines[-1] or len(lines) - 1 != window['samples']:
                        raise ValueError('unexpected sample span boundary')
                    samples.update(line + b'\n' for line in lines[:-1])
                    windows.append(dict(window, file=member['file'], archiveEntryOccurrence=member['archiveEntryOccurrence'],
                                        spanByteLength=len(span), spanSha256=hashlib.sha256(span).hexdigest()))
    archive_views, seen = [], {target_sha}
    for path in peers:
        with path.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
            duplicate = digest in seen
            seen.add(digest)
            view = dict(archiveName=path.name, archiveSha256=digest, duplicateInput=duplicate, members=[])
            archive_views.append(view)
            if duplicate:
                continue
            matches = set()
            with zipfile.ZipFile(stream) as bundle:
                for member, raw in capture_members(bundle):
                    hits = {line for part in raw.split(b'\n')[:-1] if (line := part + b'\n') in samples}
                    matches.update(hits)
                    view['members'].append(dict(member, matchingDistinctSampleBytes=len(hits)))
            view['matchingDistinctSampleBytes'] = len(matches) if view['members'] else None
    return dict(schemaVersion=1, targetArchive=target.name, targetArchiveSha256=target_sha,
                targetMembers=target_members, comparedTargetRows=sum(samples.values()),
                comparedDistinctTargetSampleBytes=len(samples), targetWindowsOmittedByAudit=omitted,
                windows=windows, peers=archive_views,
                scope='Exact LF-complete row bytes from listed target sample windows, including PID-only observations; '
                      'peer search covers canonical root input capture members only. Byte copies do not establish '
                      'writer identity or distinct presses. No match does not prove a new sample or action.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--target', type=Path, required=True)
    parser.add_argument('--peer', type=Path, action='append', required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(compare(args.target, args.peer), indent=2))
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as error:
        parser.error(str(error))


if __name__ == '__main__':
    main()
