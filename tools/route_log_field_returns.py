"""Route original field ZIPs to verified delivery packages; do not admit or modify them."""
import argparse
from collections import Counter
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
from zipfile import BadZipFile, ZipFile

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from check_log_field_inputs import (EXPORT_MANIFEST_NAME, MANIFEST_LIMIT, NATIVE_BUILD_MARKER, RUNNING_NATIVE_AVAILABILITY, SHA256,
                                    ZIP_READ_ERRORS, _reader_manifest_export_operation, log_identity, package_identity, packaged_marker_reference,
                                    read_native_digest, running_native_observation, unreadable_archive_byte_evidence)
from measure_log_zip_delta import VerifiedZipChanged, verified_zip_stream


def missing_manifest_placement(entries):
    """Root identity cannot be borrowed from transport wrappers or case aliases."""
    count = Counter()
    examples = []
    for item in entries:
        if item.is_dir():
            continue
        raw_name = item.filename
        parts = raw_name.replace('\\', '/').split('/')
        if parts[-1].casefold() == EXPORT_MANIFEST_NAME.casefold():
            kind = 'nested-manifest-name' if len(parts) > 1 else 'noncanonical-root-manifest-name'
        elif raw_name == RUNNING_NATIVE_AVAILABILITY:
            kind = 'root-availability-without-manifest'
        else:
            continue
        count[kind] += 1
        if len(examples) < 8:
            examples.append(dict(kind=kind, member=raw_name[:256], memberNameTruncated=len(raw_name)>256))
    return dict(state='non-admitting-member-hints' if count else 'no-identity-member-name-hints',
                countsByKind=dict(count), examples=examples, examplesOmitted=sum(count.values())-len(examples),
                scope='Central-directory names only. Contents not inspected; no writer or delivery attribution.')


def classify_manifest(path, *, marker_targets=None):
    try:
        with ExitStack() as stack:
            if marker_targets is None:
                stream = stack.enter_context(path.open('rb'))
            else:
                stream, digest = stack.enter_context(verified_zip_stream(path))
            try:
                archive = stack.enter_context(ZipFile(stream))
            except BadZipFile:
                if marker_targets is not None:
                    evidence = unreadable_archive_byte_evidence(stream)
                    if evidence is not None:
                        return dict(state='unreadable', zipSha256=digest, archiveByteEvidenceV1=evidence)
                return dict(state='unreadable')
            entries = archive.infolist()
            matches = [item for item in entries if item.filename == EXPORT_MANIFEST_NAME]
            if not matches:
                return dict(state='manifest-missing', missingManifestPlacementV1=missing_manifest_placement(entries))
            if len(matches) != 1:
                return dict(state='manifest-ambiguous')
            if matches[0].file_size > MANIFEST_LIMIT:
                return dict(state='manifest-over-budget')
            raw = archive.read(matches[0])
            lines = [line.removesuffix('\r') for line in raw.decode('utf-8-sig').split('\n')]
            manifest_sha = hashlib.sha256(raw).hexdigest()
            row = dict(manifestSha256=manifest_sha, **read_native_digest(lines))
            if marker_targets is not None:
                row['markerScannedZipSha256'] = digest
                writer_state, op = _reader_manifest_export_operation(
                    archive, dict(bytes=len(raw), sha256=manifest_sha), require_index_entry=True)
                observed = (running_native_observation(archive, op, None) if op is not None
                            else dict(state='writer-unqualified'))
                row['runningMarkerScanV1'] = dict(writerState=writer_state, **observed)
                labels = marker_targets.get(observed.get('reportedCompiledMarker'), ())
                # This is intentionally separate from a matching on-disk executable.
                unmatched = [label for label, native in labels if native != row.get('reportedNativeSha256')]
                if unmatched:
                    row['runtimeOnlyCandidateV1'] = dict(zipSha256=digest, deliveryLabels=unmatched,
                        diskDigestState=row['state'], fieldAdmissionProven=False)
            return row
    except VerifiedZipChanged:
        return dict(state='archive-changed-during-route')
    except (UnicodeError, NotImplementedError, *ZIP_READ_ERRORS):
        return dict(state='unreadable')


def route_field_returns(root, targets, *, package_targets=(), check_running_marker=False, scan_running_only=False):
    if scan_running_only and not check_running_marker:
        raise ValueError('running-only scan requires running-marker verification of delivery packages')
    delivery, markers_by_native, marker_targets = {}, {}, {}
    references = [(label, directory / 'YeManCC.zip', directory / 'DELIVERY-VERIFIED.json')
                  for label, directory in targets]
    references.extend(package_targets)
    for label, package, receipt_path in references:
        if label in delivery:
            raise ValueError(f'duplicate delivery label: {label}')
        receipt = json.loads(receipt_path.read_bytes())
        if not isinstance(receipt, dict):
            raise ValueError(f'delivery receipt must be an object: {label}')
        build_id = receipt.get('nativeBuildId') if check_running_marker else None
        if build_id is not None and (not isinstance(build_id, str) or not SHA256.fullmatch(build_id)):
            raise ValueError(f'invalid delivery nativeBuildId: {label}')
        marker = NATIVE_BUILD_MARKER + build_id.lower() if build_id else None
        wanted = {marker: False} if marker is not None else None
        package_sha, native = package_identity(package, receipt, native_markers=wanted)
        delivery[label] = dict(packageSha256=package_sha, expectedNativeSha256=native)
        if marker is not None and not wanted[marker]:
            raise ValueError(f'delivery EXE lacks expected embedded Native marker: {label}')
        if scan_running_only and 'nativeBuildId' not in receipt:
            reference = packaged_marker_reference(package, receipt, (package_sha, native))
            marker = reference.get('marker')
            delivery[label]['packagedMarkerReferenceV1'] = reference
        if marker is not None:
            if markers_by_native.setdefault(native, marker) != marker:
                raise ValueError(f'conflicting delivery markers for one EXE digest: {label}')
            delivery[label]['expectedCompiledMarker'] = marker
            marker_targets.setdefault(marker, []).append((label, native))
    by_native = {}
    for label, item in delivery.items():
        by_native.setdefault(item['expectedNativeSha256'], []).append(label)

    errors, skipped, results = [], [], []
    def traversal_error(error):
        errors.append(dict(path=str(error.filename), error=str(error)))

    def redirected(path):
        try:
            info = path.lstat()
        except OSError as error:
            traversal_error(error)
            return True
        return (stat.S_ISLNK(info.st_mode) or
                bool(getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT))

    if redirected(root) or not root.is_dir():
        raise ValueError('inbox must be a real directory, not a link or junction')
    for directory, names, files in os.walk(root, onerror=traversal_error):
        base = Path(directory)
        for name in sorted(names):
            if redirected(base / name):
                skipped.append(str(base / name))
                names.remove(name)
        names.sort()
        for name in sorted(files):
            path = base / name
            if path.suffix.casefold() != '.zip':
                continue
            if redirected(path):
                skipped.append(str(path))
                continue
            if scan_running_only:
                try:
                    before = path.stat()
                    first = classify_manifest(path, marker_targets=marker_targets)
                    after = path.stat()
                    stamp = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
                    if stamp(before) != stamp(after):
                        first = dict(state='archive-changed-during-route')
                except OSError as error:
                    traversal_error(error)
                    first = dict(state='unreadable')
            else:
                first = classify_manifest(path)
            native = first.get('reportedNativeSha256')
            labels = by_native.get(native)
            row = dict(path=str(path), **first)
            if labels:
                identity = log_identity(path, native, expected_running_marker=markers_by_native.get(native))
                same_archive = (not scan_running_only or
                                identity.get('zipSha256') == first.get('markerScannedZipSha256'))
                if same_archive and identity.get('manifestSha256') == first['manifestSha256']:
                    row.update(state='target-reported', matchingDeliveries=labels, fieldIdentity=identity)
                    if candidate := row.get('runtimeOnlyCandidateV1'):
                        row['state'] = 'registered-disk-runtime-conflict'
                        row['routingConflictV1'] = dict(zipSha256=candidate['zipSha256'],
                            diskDeliveryLabels=labels, runtimeDeliveryLabels=candidate['deliveryLabels'],
                            nextCheck='reconcile-export-writer-and-disk-build-before-field-review',
                            highFrequency='keep-off', fieldAdmissionProven=False)
                else:
                    row.update(state='match-not-repeatable', initiallyMatchedDeliveries=labels, fieldIdentity=identity)
            elif native is not None:
                row['state'] = 'other-reported-native'
            results.append(row)
    review_queue = {label: {} for label in delivery}
    for row in results:
        if row['state'] != 'target-reported':
            continue
        identity = row['fieldIdentity']
        digest = identity['zipSha256']
        for label in row['matchingDeliveries']:
            entry = review_queue[label].setdefault(digest, dict(
                zipSha256=digest, identityState=identity['state'],
                exportDetailReading=identity.get('exportVirtualDetail', {}).get('state'), paths=[]))
            if check_running_marker:
                entry['reportedExecutingMarkerState'] = (
                    identity.get('runningNativeBuildV1', {}).get('state', 'unavailable')
                    if 'expectedCompiledMarker' in delivery[label] else 'delivery-marker-unreported')
            entry['paths'].append(row['path'])
    result = dict(schemaVersion=1, deliveries=delivery, countsByState=dict(Counter(r['state'] for r in results)),
                reviewQueueV1=[dict(delivery=label, distinctArchives=list(entries.values()))
                               for label, entries in review_queue.items()],
                traversalErrors=errors, skippedRedirectedEntries=skipped, archives=results,
                missingManifestPlacementCountsV1=dict(Counter(row['missingManifestPlacementV1']['state']
                    for row in results if 'missingManifestPlacementV1' in row)),
                scope='ZIP routing only; missing or unreadable manifest leaves identity unknown. '
                      'Only targets are fully hashed by identity preflight; no field admission, '
                      'operator label, window, or loaded-build proof.')
    if scan_running_only:
        runtime_queue = {label: {} for label in delivery}
        conflicts = {}
        for row in results:
            if conflict := row.get('routingConflictV1'):
                entry = conflicts.setdefault(conflict['zipSha256'], dict(conflict, paths=[]))
                entry['paths'].append(row['path'])
                continue
            candidate = row.get('runtimeOnlyCandidateV1')
            if candidate is None or row['state'] == 'match-not-repeatable':
                continue
            for label in candidate['deliveryLabels']:
                entry = runtime_queue[label].setdefault(candidate['zipSha256'], dict(
                    zipSha256=candidate['zipSha256'], reportedDiskDigestState=candidate['diskDigestState'],
                    fieldAdmissionProven=False, paths=[]))
                entry['paths'].append(row['path'])
        result['runtimeOnlyRoutingV1'] = dict(
            scope='Same export-writer compiled marker but disk digest absent, invalid or different; never field admission.',
            deliveriesWithoutVerifiedMarker=[label for label, item in delivery.items()
                                             if 'expectedCompiledMarker' not in item],
            countsByMarkerState=dict(Counter(row['runningMarkerScanV1']['state'] for row in results
                                            if 'runningMarkerScanV1' in row)),
            deliveryQueue=[dict(delivery=label, distinctArchives=list(entries.values()))
                           for label, entries in runtime_queue.items()])
        result['registeredDiskRuntimeConflictsV1'] = list(conflicts.values())
        result['scope'] = ('ZIP routing only; missing or unreadable manifest leaves identity unknown. '
                           'Runtime-marker scans pin complete archives before and after inspection. '
                           'Runtime-only candidates are reported separately; no field admission, '
                           'operator label, window, or loaded-build proof.')
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--inbox', type=Path, required=True)
    cli.add_argument('--delivery', nargs=2, metavar=('LABEL', 'DIRECTORY'), action='append', default=[])
    cli.add_argument('--package-reference', nargs=3, metavar=('LABEL', 'PACKAGE', 'RECEIPT'), action='append', default=[],
                     help='Route against an on-disk package with a separate identity receipt.')
    cli.add_argument('--check-running-marker', action='store_true',
                     help='Correlate the running Native marker for receipts that declare nativeBuildId.')
    cli.add_argument('--scan-running-only', action='store_true',
                     help='With --check-running-marker, separately route compiled-marker hits without matching disk identity.')
    args = cli.parse_args()
    if not (args.delivery or args.package_reference):
        cli.error('provide --delivery or --package-reference')
    try:
        result = route_field_returns(args.inbox.absolute(), [(label, Path(path)) for label, path in args.delivery],
                                     package_targets=[(label, Path(package), Path(receipt))
                                                      for label, package, receipt in args.package_reference],
                                     check_running_marker=args.check_running_marker,
                                     scan_running_only=args.scan_running_only)
    except (ValueError, *ZIP_READ_ERRORS) as error:
        cli.error(str(error))
    print(json.dumps(result, indent=2, ensure_ascii=True))
    return 1 if result['traversalErrors'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
