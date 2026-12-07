"""Compare retained game-target snapshots with Steam lifecycle rows across original ZIPs."""

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path

from ai_log_reader import (_steam_original_instance, _steam_snapshot_instance_comparison,
                           evidence_json_loads, iter_ai_records)


MAX_INPUTS = 32
MAX_LIFECYCLE_COPY_ROWS = 16000
MAX_REPORT_BYTES = 32 * 1024 * 1024
LEGACY_SCHEMA = 'ymcc-steam-instance-cohort/1'
CURRENT_SCHEMA = 'ymcc-steam-instance-cohort/2'


def compare_cohort(paths, *, schema=CURRENT_SCHEMA):
    if not 1 <= len(paths) <= MAX_INPUTS:
        raise ValueError(f'expected 1 to {MAX_INPUTS} ZIP inputs')
    if schema not in (LEGACY_SCHEMA, CURRENT_SCHEMA):
        raise ValueError('unsupported report schema')
    archives = {}
    writer_groups = defaultdict(dict)
    scanned_rows = 0
    for path in paths:
        retained = []
        entry = None
        for frame in iter_ai_records(path, bind_source=True, include_export_writer=True,
                                     include_native_game_target_snapshot=True):
            if frame['record'] == 'file_begin':
                entry = frame
            elif frame['record'] == 'bundle_end':
                footer = frame
            else:
                relation = frame.get('steamGameLinkExportStartRelation')
                if relation is None or not relation.get('reportedLifecycleState'):
                    continue
                scanned_rows += 1
                if scanned_rows > MAX_LIFECYCLE_COPY_ROWS:
                    raise ValueError('lifecycle copy row budget exceeded; no cohort conclusion')
                pid, birth = _steam_original_instance(frame['value'])
                fields = dict(rawLineSha256=relation['rawLineSha256'], originalGamePid=pid,
                    originalGameCreation100ns=birth, reportedLifecycleState=relation['reportedLifecycleState'])
                if schema == CURRENT_SCHEMA:
                    fields['observedAtTick'] = relation['observedAtTick']
                retained.append((fields,
                    dict(entry=entry['entry'], archiveEntryOccurrence=entry['archiveEntryOccurrence'],
                         memberSha256=entry['sha256'], **{key: frame[key] for key in ('line', 'byteOffset', 'byteLength')})))
        identity = footer['sourceArchiveIdentity']
        if not footer['coverageComplete'] or identity['state'] != 'matching-pre-and-post-scan':
            raise ValueError(f'incomplete archive scan or unstable ZIP identity: {path}')
        sha = identity['evidence']['sha256']
        if sha in archives:
            archives[sha]['inputPaths'].append(str(path))
            continue
        operation = footer['reportedExportOperationV1']
        archives[sha] = dict(inputPaths=[str(path)], archiveIdentity=identity['evidence'],
                             reportedExportOperation=operation, snapshot=footer['nativeGameTargetSnapshotV1'])
        if operation is None:
            continue
        writer = operation['writerPid'], operation['writerProcessCreation100ns']
        for fields, locator in retained:
            record = writer_groups[writer].setdefault(fields['rawLineSha256'], dict(fields, copies=[]))
            if any(record[key] != value for key, value in fields.items()):
                raise ValueError('inconsistent lifecycle bytes across retained copies')
            record['copies'].append(dict(archiveSha256=sha, **locator))

    for archive in archives.values():
        operation = archive['reportedExportOperation']
        if operation is None:
            archive['comparison'] = dict(state='export-writer-unavailable')
            continue
        writer = operation['writerPid'], operation['writerProcessCreation100ns']
        by_instance = Counter((row['originalGamePid'], row['originalGameCreation100ns'])
                              for row in writer_groups[writer].values())
        comparison = _steam_snapshot_instance_comparison(archive['snapshot'],
            {key: (count, None) for key, count in by_instance.items()}, 0)
        archive['comparison'] = dict(state=comparison['state'], distinctRowsByIdentityComparison=
            comparison['rowsByIdentityComparison'], distinctLifecycleLineDigests=sum(by_instance.values()))
        if schema == CURRENT_SCHEMA and comparison['state'] == 'compared-retained-rows':
            archive['comparison']['sameInstanceLifecycleByExportStart'] = _same_instance_lifecycle_by_export_start(
                archive['snapshot'], operation, writer_groups[writer].values())
    return dict(schema=schema,
        scope='Retained export-writer lifecycle lines grouped by writer PID and process creation time. '
              'Same whole-line digest counts once per writer, not once per runtime event. '
              'Snapshot writer and observation time are not bound; evidence does not establish link at export.',
        inputCount=len(paths), distinctArchiveCount=len(archives), archives=list(archives.values()),
        writerGroups=[dict(writerPid=writer[0], writerProcessCreation100ns=writer[1],
            distinctLifecycleLineDigests=len(rows), retainedLineCopies=sum(len(x['copies']) for x in rows.values()),
            rows=list(rows.values())) for writer, rows in writer_groups.items()])


def _same_instance_lifecycle_by_export_start(snapshot, operation, rows):
    partitions = {key: Counter() for key in ('before-export-start', 'same-tick', 'after-export-start')}
    target_pid = snapshot['reportedTargetPid']
    target_birth = snapshot['reportedTargetProcessCreation100ns']
    started_tick = int(operation['startedTickMs'])
    for row in rows:
        if row['originalGamePid'] != target_pid or row['originalGameCreation100ns'] != target_birth:
            continue
        tick = int(row['observedAtTick'])
        if tick < started_tick:
            partition = 'before-export-start'
        elif tick > started_tick:
            partition = 'after-export-start'
        else:
            partition = 'same-tick'
        partitions[partition][row['reportedLifecycleState']] += 1
    return dict(exportStartedTickMs=operation['startedTickMs'],
        distinctLifecycleLineDigestsByState={key: dict(counts) for key, counts in partitions.items()},
        scope='Compares reported observation ticks with this archive operation start for the same writer. '
              'A shared tick leaves order unknown. The snapshot observation time and live link state remain unknown.')


def _verification_projection(report):
    if (not isinstance(report, dict) or report.get('schema') not in (LEGACY_SCHEMA, CURRENT_SCHEMA) or
            not isinstance(report.get('archives'), list)):
        raise ValueError('unsupported report')
    archives = []
    for archive in report['archives']:
        if not isinstance(archive, dict):
            raise ValueError('invalid report archive')
        paths = archive.get('inputPaths')
        if not isinstance(paths, list) or not paths or not all(isinstance(path, str) for path in paths):
            raise ValueError('invalid report input paths')
        archives.append(dict(archive, inputPaths=len(paths)))
    return dict(report, archives=archives)


def verify_cohort_report(paths, report_path):
    scope = ('Recomputes the report from supplied ZIPs. Path text is informational. '
             'First occurrence order of distinct ZIPs, input multiplicities, row locators and comparisons must match.')
    try:
        with report_path.open('rb') as stream:
            raw = stream.read(MAX_REPORT_BYTES + 1)
        if len(raw) > MAX_REPORT_BYTES:
            return dict(state='report-byte-budget-exceeded', scope=scope)
        listed = _verification_projection(evidence_json_loads(raw))
    except (OSError, ValueError):
        return dict(state='invalid-or-unreadable-report', scope=scope)
    try:
        actual = _verification_projection(compare_cohort(paths, schema=listed['schema']))
    except (OSError, ValueError) as exc:
        return dict(state='cohort-recompute-failed', reason=str(exc), scope=scope)
    # JSON equality keeps bools and integers distinct.
    if json.dumps(listed, sort_keys=True) != json.dumps(actual, sort_keys=True):
        return dict(state='report-content-mismatch', scope=scope)
    return dict(state='verified', distinctArchiveCount=actual['distinctArchiveCount'], scope=scope)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--zip', type=Path, action='append', required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--output', type=Path)
    mode.add_argument('--verify-report', type=Path)
    args = parser.parse_args()
    if args.verify_report is not None:
        result = verify_cohort_report(args.zip, args.verify_report)
        print(json.dumps(result, ensure_ascii=False))
        return 0 if result['state'] == 'verified' else 3
    try:
        if args.output.exists() or args.output.is_symlink():
            raise ValueError('output already exists')
        report = compare_cohort(args.zip)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open('x', encoding='utf-8', newline='\n') as stream:
            json.dump(report, stream, ensure_ascii=False, allow_nan=False, indent=2)
            stream.write('\n')
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
