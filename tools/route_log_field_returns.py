"""Route original field ZIPs to verified delivery packages; do not admit or modify them."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import stat
from zipfile import ZipFile

from check_log_field_inputs import (EXPORT_MANIFEST_NAME, MANIFEST_LIMIT, ZIP_READ_ERRORS,
                                    log_identity, package_identity, read_native_digest)


def classify_manifest(path):
    try:
        with ZipFile(path) as archive:
            matches = [item for item in archive.infolist() if item.filename == EXPORT_MANIFEST_NAME]
            if len(matches) != 1:
                return dict(state='manifest-ambiguous' if matches else 'manifest-missing')
            if matches[0].file_size > MANIFEST_LIMIT:
                return dict(state='manifest-over-budget')
            raw = archive.read(matches[0])
            lines = [line.removesuffix('\r') for line in raw.decode('utf-8-sig').split('\n')]
            return dict(manifestSha256=hashlib.sha256(raw).hexdigest(), **read_native_digest(lines))
    except (UnicodeError, NotImplementedError, *ZIP_READ_ERRORS):
        return dict(state='unreadable')


def route_field_returns(root, targets):
    delivery = {}
    for label, directory in targets:
        if label in delivery:
            raise ValueError(f'duplicate delivery label: {label}')
        receipt = json.loads((directory / 'DELIVERY-VERIFIED.json').read_bytes())
        if not isinstance(receipt, dict):
            raise ValueError(f'delivery receipt must be an object: {label}')
        package_sha, native = package_identity(directory / 'YeManCC.zip', receipt)
        delivery[label] = dict(packageSha256=package_sha, expectedNativeSha256=native)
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
            first = classify_manifest(path)
            native = first.get('reportedNativeSha256')
            labels = by_native.get(native)
            row = dict(path=str(path), **first)
            if labels:
                identity = log_identity(path, native)
                if identity.get('manifestSha256') == first['manifestSha256']:
                    row.update(state='target-reported', matchingDeliveries=labels, fieldIdentity=identity)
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
            entry['paths'].append(row['path'])
    return dict(schemaVersion=1, deliveries=delivery, countsByState=dict(Counter(r['state'] for r in results)),
                reviewQueueV1=[dict(delivery=label, distinctArchives=list(entries.values()))
                               for label, entries in review_queue.items()],
                traversalErrors=errors, skippedRedirectedEntries=skipped, archives=results,
                scope='ZIP routing only; missing or unreadable manifest leaves identity unknown. '
                      'Only targets are fully hashed by identity preflight; no field admission, '
                      'operator label, window, or loaded-build proof.')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--inbox', type=Path, required=True)
    cli.add_argument('--delivery', nargs=2, metavar=('LABEL', 'DIRECTORY'), action='append', required=True)
    args = cli.parse_args()
    try:
        result = route_field_returns(args.inbox.absolute(), [(label, Path(path)) for label, path in args.delivery])
    except (ValueError, *ZIP_READ_ERRORS) as error:
        cli.error(str(error))
    print(json.dumps(result, indent=2, ensure_ascii=True))
    return 1 if result['traversalErrors'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
