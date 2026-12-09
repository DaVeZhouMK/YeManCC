"""Read one ROG Fan Host return against its independently verified delivery."""
import argparse
import json
import re
from pathlib import Path

from check_log_field_inputs import (SHA256, checked_high_frequency_package, compare_fan_payload_identity,
                                    log_identity, parse_cost_capture_window, running_marker_gate)
from log_lane_audit import audit_zip, source_policy


def check_field(delivery, field, source, *, attempt_window=None):
    window = parse_cost_capture_window(*attempt_window) if attempt_window is not None else None
    receipt = json.loads((delivery / 'DELIVERY-VERIFIED.json').read_bytes())
    mvid = receipt.get('expectedFanHostMvidGuidBytesHexV1')
    if not isinstance(mvid, str) or not re.fullmatch('[0-9a-f]{32}', mvid) or mvid == '0' * 32:
        raise ValueError('expected a verified Fan Host MVID reference')
    for key in ('nativeBuildId', 'fanHostSha256', 'fanBackendSha256', 'fanPayloadManifestSha256'):
        if not isinstance(receipt.get(key), str) or not SHA256.fullmatch(receipt[key]):
            raise ValueError(f'missing or invalid delivery pin: {key}')
    package_sha, native_sha, marker, reference, _ = checked_high_frequency_package(
        delivery / 'YeManCC.zip', receipt, True)
    export = log_identity(field, native_sha, expected_running_marker=marker)
    report = dict(schemaVersion=1, state='field-build-unqualified', packageSha256=package_sha,
                  nativeReference=reference, fieldIdentity=export,
                  fanPayloadDiskComparisonV1=compare_fan_payload_identity(export, receipt),
                  expectedHostMvid=mvid, highFrequency='keep-off', physicalOutcomeProven=False,
                  scope='Retained root fault ledger only. Optional window filters reported failure UTC labels, '
                        'not parent, operator attempt, or physical attribution.')
    if not running_marker_gate(export):
        return report
    audit = audit_zip(field, source_policy(source.read_text(encoding='utf-8-sig')),
                      fan_initialization_window_ms=window, fan_initialization_expected_mvid=mvid)
    if audit['zipSha256'] != export['zipSha256'] or audit['zipSizeBytes'] is None:
        return dict(report, state='archive-drift-or-unreadable')
    if audit['memberReadCoverageComplete'] is not True:
        return dict(report, state='resolve-archive-read-coverage')
    root = 'fan-host-fault.log'
    members = [row for row in audit['files'] if row['file'].casefold() == root and row['containerOnly'] is False]
    if len(members) != 1 or members[0]['file'] != root:
        return dict(report, state='fault-ledger-unavailable-or-ambiguous')
    views = audit['commonEvidence'].get('fanHostOutcomeEvidence', {}).get('files', ())
    view = next((row for row in views if row['file'] == root and row['containerOnly'] is False
                 and row['archiveEntryOccurrence'] == members[0]['archiveEntryOccurrence']), None)
    failure = view.get('initializationFailureV1') if view else None
    report['state'] = 'no-qualifying-retained-failure-observed'
    if failure is not None:
        report['retainedFailureEvidenceV1'] = failure
        unqualified = failure.get('failureWindowV1', {}).get('retainedFailureRowsByRelation', {}).get('unqualified-time', 0)
        if unqualified:
            report['failureTimeReviewV1'] = dict(unqualifiedTimeRows=unqualified,
                scope='Retained root failure rows with unqualified UTC labels; not included in the attempt window.')
            if not failure['rows']:
                report['state'] = 'review-retained-failure-time-before-window-conclusion'
        if failure['rows']:
            counts = failure['expectedHostEvidenceV1']['branchCounts']
            explicit = ('token-not-visible', 'directory-not-private', 'file-not-private')
            report['retainedMatchingHostBranchCounts'] = counts
            report['state'] = ('review-retained-branch-evidence' if any(counts.get(key) for key in explicit)
                               else 'branch-not-qualified-for-expected-host')
    occurrence = members[0]['archiveEntryOccurrence']
    warnings = []
    for row in audit['coverageWarnings']:
        if (row.get('file') != root or row.get('containerOnly') is not False or
                row.get('archiveEntryOccurrence') != occurrence or
                not any(row.get(key) for key in ('invalidRows', 'nonObjectLines', 'utf8ReplacementCharacters'))):
            continue
        evidence = row.get('invalidLineByteEvidence') or {}
        warnings.append(dict(member=root, archiveEntryOccurrence=occurrence, archiveSha256=audit['zipSha256'],
                             invalidRows=row['invalidRows'], nonObjectLines=row['nonObjectLines'],
                             utf8ReplacementCharacters=row['utf8ReplacementCharacters'], spanIncludesLf=False,
                             examples=evidence.get('observations', []), rowsNotListed=evidence.get('rowsNotListed')))
    if warnings:
        report.update(state='review-root-fault-ledger-parse-warnings',
                      rootFaultLedgerParseWarningsV1=warnings)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('delivery', 'zip', 'source'):
        parser.add_argument('--' + key, type=Path, required=True)
    parser.add_argument('--attempt-window', nargs=2, metavar=('START', 'END_EXCLUSIVE'),
                        help='operator-supplied bounds with UTC offsets; filters failure timestamps only')
    args = parser.parse_args()
    try:
        report = check_field(args.delivery, args.zip, args.source, attempt_window=args.attempt_window)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
