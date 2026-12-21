"""Index identical invalid line bytes in a multi-ZIP log_lane_audit report."""
import argparse
from zipfile import BadZipFile
from collections import Counter, defaultdict
import json
from pathlib import Path
import re

from ai_log_reader import evidence_json_loads


SHA256 = re.compile(r'[0-9a-f]{64}')


def warning_overlap(report, *, max_groups=64, max_witnesses=8):
    archives = set()
    groups = defaultdict(list)
    counts = Counter()
    for archive in report['archives']:
        sha = archive['zipSha256']
        if sha in archives:
            counts['duplicateArchiveInputs'] += 1
            continue
        if not isinstance(sha, str) or not SHA256.fullmatch(sha):
            raise ValueError('invalid archive SHA-256')
        archives.add(sha)
        if archive.get('memberReadCoverageComplete') is not True:
            counts['archivesWithIncompleteMemberReads'] += 1
        for warning in archive['coverageWarnings']:
            counts['coverageWarnings'] += 1
            evidence = warning.get('invalidLineByteEvidence')
            if evidence is None:
                counts['warningsWithoutInvalidLineByteEvidence'] += 1
                continue
            rows = evidence['observations']
            total = evidence['invalidRowsObserved']
            if type(total) is not int or total < len(rows):
                raise ValueError('invalid line witness count')
            counts['invalidRowsAcrossArchives'] += total
            counts['rowsNotIndexedBySource'] += total - len(rows)
            for row in rows:
                digest, size, lf = (row[k] for k in ('rawLineSha256', 'byteLength', 'terminatedByLf'))
                if (not isinstance(digest, str) or not SHA256.fullmatch(digest) or type(size) is not int or
                        size < 0 or type(lf) is not bool):
                    raise ValueError('invalid line fingerprint')
                # The line hash excludes the LF delimiter. Keep terminated and EOF witnesses apart.
                groups[(digest, size, lf)].append(dict(
                    zipSha256=sha, file=warning['file'], archiveEntryOccurrence=warning.get('archiveEntryOccurrence'),
                    line=row['line'], byteOffset=row['byteOffset'], kind=row['kind']))

    def archive_count(rows):
        return len({row['zipSha256'] for row in rows})

    ranked = sorted(groups, key=lambda key: (-archive_count(groups[key]), -len(groups[key]), key))
    summary = []
    for digest, size, lf in ranked[:max_groups]:
        rows = groups[digest, size, lf]
        # Prefer one witness per ZIP before adding other occurrences from that ZIP.
        first, rest, seen = [], [], set()
        for row in rows:
            sha = row['zipSha256']
            (rest if sha in seen else first).append(row)
            seen.add(sha)
        summary.append(dict(rawLineSha256=digest, byteLength=size, terminatedByLf=lf,
                            observations=len(rows), archives=len(seen), witnesses=(first + rest)[:max_witnesses],
                            witnessesNotListed=max(0, len(rows) - max_witnesses)))
    total_indexed = sum(map(len, groups.values()))
    return dict(schemaVersion=1, scope='indexed malformed-row bytes in supplied audit; not writer or incident identity',
                uniqueArchives=len(archives), duplicateArchiveInputs=counts['duplicateArchiveInputs'],
                archivesWithIncompleteMemberReads=counts['archivesWithIncompleteMemberReads'],
                coverageWarnings=counts['coverageWarnings'],
                warningsWithoutInvalidLineByteEvidence=counts['warningsWithoutInvalidLineByteEvidence'],
                invalidRowsAcrossArchives=counts['invalidRowsAcrossArchives'], rowsIndexed=total_indexed,
                rowsNotIndexedBySource=counts['rowsNotIndexedBySource'], fingerprints=len(groups),
                fingerprintsInMultipleArchives=sum(archive_count(rows) > 1 for rows in groups.values()),
                maxListedFingerprints=max_groups, maxWitnessesPerFingerprint=max_witnesses,
                fingerprintsNotListed=max(0, len(groups) - max_groups), groups=summary)


def verify_prefixes(result, paths):
    """Verify only displayed line witnesses. No archive paths are taken from reports."""
    import hashlib
    from zipfile import ZipFile
    from measure_log_zip_delta import verified_zip_stream
    from ai_log_reader import MAX_MEMBERS
    pending = defaultdict(list)
    for group in result['groups']:
        for row in group['witnesses']:
            pending[row['zipSha256']].append((group,row))
    for path in paths:
        with verified_zip_stream(path) as (stream,digest):
            wanted = pending.pop(digest,[])
            if not wanted:
                continue
            with ZipFile(stream) as archive:
                if len(archive.infolist()) > MAX_MEMBERS:
                    raise ValueError('ZIP member count exceeds budget')
                for group,row in wanted:
                    matches = [m for m in archive.infolist() if m.filename == row['file']]
                    offset, line = row['byteOffset'], row['line']
                    if (len(matches) != 1 or type(row['archiveEntryOccurrence']) is not int
                            or row['archiveEntryOccurrence'] != 0):
                        raise ValueError('missing or ambiguous ZIP member')
                    if type(offset) is not int or offset < 0 or type(line) is not int or line < 1:
                        raise ValueError('invalid row locator')
                    end = offset + group['byteLength']
                    stop = end + int(group['terminatedByLf'])
                    if stop > min(matches[0].file_size,16*1024*1024):
                        raise ValueError('prefix exceeds member or verification budget')
                    with archive.open(matches[0]) as source:
                        prefix = source.read(stop)
                    if (len(prefix) != stop or (offset and prefix[offset-1] != 10)
                            or prefix.count(b'\n',0,offset) != line-1
                            or prefix.find(b'\n',offset,end) != -1
                            or (prefix[end:] != b'\n' if group['terminatedByLf'] else end != matches[0].file_size)
                            or hashlib.sha256(prefix[offset:end]).hexdigest() != group['rawLineSha256']):
                        raise ValueError('invalid line witness disagrees with ZIP')
                    row['prefixThroughLineSha256'] = hashlib.sha256(prefix).hexdigest()
    if pending:
        raise ValueError('missing original ZIP for listed witnesses')
    for group in result['groups']:
        group['distinctListedPrefixes'] = len({r['prefixThroughLineSha256'] for r in group['witnesses']})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('audit', type=Path)
    parser.add_argument('--zip', type=Path, action='append',
                        help='verify listed line prefixes against original archives, repeat per archive')
    args = parser.parse_args()
    try:
        report = evidence_json_loads(args.audit.read_bytes())
        result = warning_overlap(report)
        if args.zip:
            verify_prefixes(result,args.zip)
    except (OSError, ValueError, TypeError, KeyError, RuntimeError, BadZipFile) as error:
        parser.error(str(error))
    print(json.dumps(result, indent=2, ensure_ascii=True))


if __name__ == '__main__':
    main()
