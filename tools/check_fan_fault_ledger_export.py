"""Verify the exported active FanHost fault ledger without changing retention."""
import argparse
from collections import defaultdict
import hashlib
import json
import os
from pathlib import Path
import re
from zipfile import BadZipFile, ZipFile
import zlib

MANIFEST = 'YeManCC-export-manifest.txt'
LEDGER = 'fan-host-fault.log'
FIELDS = ('hostFaultLedgerStatus', 'hostFaultLedgerPacked', 'hostFaultLedgerSize', 'hostFaultLedgerSha256')
READ_ERRORS = (OSError, BadZipFile, zlib.error, EOFError, RuntimeError, UnicodeError)


def _same_file_snapshot(before, after):
    return (os.path.samestat(before, after) and
            (before.st_size, before.st_mtime_ns) == (after.st_size, after.st_mtime_ns))


def audit(archive_path, budget_bytes):
    if type(budget_bytes) is not int or budget_bytes <= 0:
        raise ValueError('budget_bytes must be a positive integer')
    result = dict(schemaVersion=1, budgetBytes=budget_bytes, budgetState='unverified',
                  scope='Active root fault member only; uncompressed bytes, not a production cap, '
                        'complete fault history, or evidence of device outcome.')
    try:
        path = Path(archive_path)
        named_before = path.stat()
        with path.open('rb', buffering=0) as stream:
            before = os.fstat(stream.fileno())
            if not _same_file_snapshot(named_before, before):
                return dict(result, state='archive-changed-during-read')
            result['archiveSha256'] = hashlib.file_digest(stream, 'sha256').hexdigest()
            stream.seek(0)
            try:
                with ZipFile(stream) as archive:
                    report = _audit_members(archive, dict(result))
            except READ_ERRORS:
                report = dict(result, state='read-failed')
            stream.seek(0)
            final_sha = hashlib.file_digest(stream, 'sha256').hexdigest()
            after = os.fstat(stream.fileno())
            try:
                named_after = path.stat()
            except OSError:
                named_after = None
            if (final_sha != result['archiveSha256'] or
                    not _same_file_snapshot(before, after) or named_after is None or
                    not _same_file_snapshot(after, named_after)):
                result.pop('archiveSha256')
                return dict(result, state='archive-changed-during-read')
            return report
    except READ_ERRORS:
        result.pop('archiveSha256', None)
        return dict(result, state='read-failed')


def _audit_members(archive, result):
    names = defaultdict(list)
    for entry in archive.infolist():
        if entry.filename in (MANIFEST, LEDGER):
            names[entry.filename].append(entry)
    if any(len(names[name]) > 1 for name in (MANIFEST, LEDGER)):
        return dict(result, state='ambiguous-root-member')
    if not names[MANIFEST]:
        return dict(result, state='manifest-missing')
    manifest, = names[MANIFEST]
    if manifest.file_size > 2 * 1024 * 1024:
        return dict(result, state='manifest-over-reader-limit')
    manifest_data = archive.read(manifest)
    if len(manifest_data) != manifest.file_size:
        raise BadZipFile('Manifest size differs from bytes read')
    fields = defaultdict(list)
    for line in manifest_data.decode('utf-8-sig').splitlines():
        key, sep, value = line.partition('=')
        if sep and key in FIELDS:
            fields[key].append(value)
    if any(len(values) > 1 for values in fields.values()):
        return dict(result, state='ambiguous-manifest-field')
    status, packed, size, digest = (fields.get(key, [None])[0] for key in FIELDS)
    if names[LEDGER]:
        member, = names[LEDGER]
        hasher = hashlib.sha256()
        member_bytes = 0
        with archive.open(member) as stream:
            while chunk := stream.read(256 * 1024):
                member_bytes += len(chunk)
                hasher.update(chunk)
        if member_bytes != member.file_size:
            raise BadZipFile('Ledger size differs from bytes read')
        budget = result['budgetBytes']
        result.update(memberBytes=member_bytes, compressedMemberBytes=member.compress_size,
                      memberSha256=hasher.hexdigest(), budgetState='over' if member_bytes > budget else 'within',
                      bytesOverBudget=max(0, member_bytes - budget))
    if status is None:
        return dict(result, state='receipt-not-reported')
    if status == 'missing' or status.startswith('missing ('):
        return dict(result, state=('receipt-member-conflict' if names[LEDGER] or packed == '1' else
                                   'reported-missing' if packed == '0' else 'receipt-invalid'))
    if status.startswith('error:') or (digest is not None and digest.startswith('error:')):
        return dict(result, state='producer-reported-read-error')
    if (status != 'present' or packed not in ('0', '1') or size is None or
            not re.fullmatch(r'[0-9]{1,20}', size) or digest is None or not re.fullmatch(r'[a-fA-F0-9]{64}', digest)):
        return dict(result, state='receipt-invalid')
    if packed != '1' or not names[LEDGER]:
        return dict(result, state='receipt-member-conflict')
    if int(size) != result['memberBytes'] or digest.lower() != result['memberSha256']:
        return dict(result, state='receipt-byte-mismatch')
    return dict(result, state='receipt-bytes-match')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--budget-bytes', type=int, required=True, help='Explicit review threshold, not production policy.')
    args = parser.parse_args()
    if args.budget_bytes <= 0:
        parser.error('--budget-bytes must be positive')
    report = audit(args.archive, args.budget_bytes)
    print(json.dumps(report, indent=2))
    return 0 if report['state'] == 'receipt-bytes-match' and report['budgetState'] == 'within' else 1


if __name__ == '__main__':
    raise SystemExit(main())
