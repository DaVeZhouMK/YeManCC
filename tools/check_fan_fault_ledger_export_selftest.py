from contextlib import contextmanager
from hashlib import sha256
import os
from pathlib import Path
import stat
import struct
import sys
import unittest
from unittest.mock import patch
import warnings
from zipfile import BadZipFile, ZipFile, ZIP_DEFLATED

if __name__ == '__main__':
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).absolute().parent))

from check_fan_fault_ledger_export import LEDGER, MANIFEST, _audit_members, audit
from fixtures.sleep_residency.output_scope import checked_output, project_workspace


class ScratchBoundary:
    @staticmethod
    def error(message):
        raise RuntimeError(message)


@contextmanager
def ledger_scratch():
    workspace = project_workspace(Path(__file__).absolute().parents[1])
    if workspace.as_posix().lower() != 'g:/yemancc-work':
        raise RuntimeError('Run the ledger fixture from the G workspace mainline')
    folder = checked_output(ScratchBoundary, workspace, workspace / 'Testing/YMCC/Workspace/fan-ledger-export-scratch')
    try:
        folder.mkdir()
    except FileExistsError as error:
        raise RuntimeError(f'Fan ledger scratch slot is already occupied: {folder}') from error
    owned = folder.lstat()

    def verify_owner():
        current = checked_output(ScratchBoundary, workspace, folder).lstat()
        if (not owned.st_ino or not os.path.samestat(owned, current) or
                owned.st_birthtime_ns != current.st_birthtime_ns):
            raise RuntimeError(f'Refusing to clean replaced fan ledger scratch: {folder}')

    try:
        yield folder
    finally:
        verify_owner()
        entries = list(folder.iterdir())
        for entry in entries:
            info = entry.lstat()
            if (entry.name not in {'test.zip', 'alternate.zip'} or not stat.S_ISREG(info.st_mode) or
                    info.st_nlink != 1 or info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT):
                raise RuntimeError(f'Refusing to clean unexpected fan ledger scratch entry: {entry}')
        verify_owner()
        for entry in entries:
            entry.unlink()
        folder.rmdir()


class FaultLedgerExportTests(unittest.TestCase):
    data = b'{"eventName":"hc.initialization.failure"}\n'
    receipt = (f'hostFaultLedgerStatus=present\nhostFaultLedgerPacked=1\n'
               f'hostFaultLedgerSize={len(data)}\nhostFaultLedgerSha256={sha256(data).hexdigest()}\n')

    def report(self, entries, budget=64):
        with ledger_scratch() as folder:
            path = Path(folder) / 'test.zip'
            with warnings.catch_warnings():
                warnings.filterwarnings('ignore', 'Duplicate name:')
                with ZipFile(path, 'x', ZIP_DEFLATED) as archive:
                    for name, data in entries:
                        archive.writestr(name, data)
            return audit(path, budget)

    def test_budget_is_uncompressed_and_inclusive(self):
        for budget, verdict in ((len(self.data), 'within'), (len(self.data) - 1, 'over')):
            with self.subTest(budget=budget):
                report = self.report([(MANIFEST, self.receipt), (LEDGER, self.data)], budget)
                self.assertEqual(report['state'], 'receipt-bytes-match')
                self.assertEqual(report['budgetState'], verdict)
                self.assertEqual(report['bytesOverBudget'], len(self.data) - budget)

    def test_byte_mismatch(self):
        report = self.report([(MANIFEST, self.receipt), (LEDGER, self.data.replace(b'hc', b'xx'))])
        self.assertEqual(report['state'], 'receipt-byte-mismatch')

    def test_short_member_stream_cannot_bind_receipt_or_budget(self):
        for name in (MANIFEST, LEDGER):
            with self.subTest(member=name), ledger_scratch() as folder:
                path = folder / 'test.zip'
                receipt = self.receipt.replace(f'Size={len(self.data)}\n', f'Size={len(self.data) + 1}\n')
                with ZipFile(path, 'x', ZIP_DEFLATED) as archive:
                    archive.writestr(MANIFEST, receipt if name == LEDGER else self.receipt)
                    archive.writestr(LEDGER, self.data)
                raw = bytearray(path.read_bytes())
                with ZipFile(path) as archive:
                    entry = archive.getinfo(name)
                    # This fixture has no central-directory extras, comments or ZIP64 fields.
                    central = archive.start_dir + (46 + len(MANIFEST) if name == LEDGER else 0)
                self.assertEqual(raw[central:central + 4], b'PK\x01\x02')
                self.assertEqual(raw[entry.header_offset:entry.header_offset + 4], b'PK\x03\x04')
                struct.pack_into('<I', raw, central + 24, entry.file_size + 1)
                struct.pack_into('<I', raw, entry.header_offset + 22, entry.file_size + 1)
                path.write_bytes(raw)
                with ZipFile(path) as archive:
                    self.assertEqual(archive.getinfo(name).file_size, entry.file_size + 1)
                    self.assertEqual(len(archive.read(name)), entry.file_size)
                report = audit(path, 64)
                self.assertEqual(report['state'], 'read-failed', report)
                self.assertEqual(report['budgetState'], 'unverified')
                self.assertEqual(report['archiveSha256'], sha256(raw).hexdigest())
                for key in ('memberBytes', 'compressedMemberBytes', 'memberSha256', 'bytesOverBudget'):
                    self.assertNotIn(key, report)

    def test_rejects_same_size_rewrite_with_restored_mtime(self):
        with ledger_scratch() as folder:
            path = Path(folder) / 'test.zip'
            with ZipFile(path, 'x', ZIP_DEFLATED) as archive:
                archive.writestr(MANIFEST, self.receipt)
                archive.writestr(LEDGER, self.data)
                archive.comment = b'before'
            stat = path.stat()

            def rewrite_after_members(archive, result):
                report = _audit_members(archive, result)
                self.assertEqual(report['state'], 'receipt-bytes-match')
                with path.open('r+b') as stream:
                    stream.seek(-6, os.SEEK_END)
                    stream.write(b'after!')
                os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns))
                current = path.stat()
                self.assertEqual((current.st_size, current.st_mtime_ns),
                                 (stat.st_size, stat.st_mtime_ns))
                return report

            with patch('check_fan_fault_ledger_export._audit_members', rewrite_after_members):
                report = audit(path, 64)
            self.assertEqual(report['state'], 'archive-changed-during-read')
            self.assertNotIn('archiveSha256', report)
            self.assertNotIn('memberSha256', report)

    def test_absence_and_read_error_are_separate(self):
        for receipt, state in ((self.receipt, 'receipt-member-conflict'),
                               ('hostFaultLedgerStatus=missing (not proof)\nhostFaultLedgerPacked=0\n', 'reported-missing'),
                               ('hostFaultLedgerStatus=error:5\n', 'producer-reported-read-error'),
                               ('', 'receipt-not-reported')):
            with self.subTest(state=state):
                report = self.report([(MANIFEST, receipt), ('nested/' + LEDGER, self.data)])
                self.assertEqual(report['state'], state)
                self.assertEqual(report['budgetState'], 'unverified')

    def test_zero_filled_export_is_unreadable_not_missing(self):
        data = bytes(389_120)
        with ledger_scratch() as folder:
            path = folder / 'test.zip'
            with path.open('xb') as stream:
                stream.write(data)
            report = audit(path, 64)
        self.assertEqual(report['state'], 'read-failed')
        self.assertEqual(report['budgetState'], 'unverified')
        self.assertEqual(report['archiveSha256'], sha256(data).hexdigest())
        for key in ('memberBytes', 'compressedMemberBytes', 'memberSha256', 'bytesOverBudget'):
            self.assertNotIn(key, report)

    def test_zip_read_error_still_checks_archive_stability(self):
        with ledger_scratch() as folder:
            path = Path(folder) / 'test.zip'
            with ZipFile(path, 'x', ZIP_DEFLATED) as archive:
                archive.writestr(MANIFEST, self.receipt)
                archive.writestr(LEDGER, self.data)
                archive.comment = b'before'
            before = path.stat()

            def corrupt_during_read(archive, result):
                with path.open('r+b') as stream:
                    stream.seek(-6, os.SEEK_END)
                    stream.write(b'after!')
                os.utime(path, ns=(before.st_atime_ns, before.st_mtime_ns))
                now = path.stat()
                self.assertEqual((now.st_size, now.st_mtime_ns), (before.st_size, before.st_mtime_ns))
                raise BadZipFile('simulated member read failure')

            with patch('check_fan_fault_ledger_export._audit_members', side_effect=BadZipFile('stable defect')):
                stable = audit(path, 64)
            self.assertEqual(stable['state'], 'read-failed')
            self.assertNotIn('memberSha256', stable)

            with patch('check_fan_fault_ledger_export._audit_members', corrupt_during_read):
                changed = audit(path, 64)
            self.assertEqual(changed['state'], 'archive-changed-during-read')
            self.assertNotIn('archiveSha256', changed)
            self.assertNotIn('memberSha256', changed)

    def test_rejects_path_identity_change_after_member_read(self):
        with ledger_scratch() as folder:
            path = Path(folder) / 'test.zip'
            alternate = path.with_name('alternate.zip')
            with ZipFile(path, 'x', ZIP_DEFLATED) as archive:
                archive.writestr(MANIFEST, self.receipt)
                archive.writestr(LEDGER, self.data)
            alternate.write_bytes(path.read_bytes())
            original = path.stat()
            os.utime(alternate, ns=(original.st_atime_ns, original.st_mtime_ns))
            replacement = alternate.stat()
            self.assertFalse(os.path.samestat(original, replacement))
            self.assertEqual((original.st_size, original.st_mtime_ns),
                             (replacement.st_size, replacement.st_mtime_ns))
            real_stat = Path.stat
            observed = False

            def read_members(archive, result):
                nonlocal observed
                report = _audit_members(archive, result)
                self.assertEqual(report['state'], 'receipt-bytes-match')
                observed = True
                return report

            def observe_path(candidate, *args, **kwargs):
                if candidate == path and observed:
                    return replacement
                return real_stat(candidate, *args, **kwargs)

            # Model a replacement without depending on Windows rename sharing.
            with patch('check_fan_fault_ledger_export._audit_members', read_members), patch.object(Path, 'stat', observe_path):
                report = audit(path, 64)
            self.assertEqual(report['state'], 'archive-changed-during-read')
            self.assertNotIn('archiveSha256', report)
            self.assertNotIn('memberSha256', report)

    def test_ambiguous_sources_are_not_bound(self):
        for entries, state in (([(MANIFEST, self.receipt), (LEDGER, self.data), (LEDGER, self.data)],
                                'ambiguous-root-member'),
                               ([(MANIFEST, self.receipt + 'hostFaultLedgerPacked=1\n'), (LEDGER, self.data)],
                                'ambiguous-manifest-field')):
            with self.subTest(state=state):
                report = self.report(entries)
                self.assertEqual(report['state'], state)
                self.assertNotIn('memberSha256', report)

    def test_scratch_refuses_second_claim_and_cleans_on_exception(self):
        with self.assertRaisesRegex(ValueError, 'fixture exception'):
            with ledger_scratch() as folder:
                marker = folder / 'test.zip'
                marker.write_bytes(b'owned')
                with self.assertRaisesRegex(RuntimeError, 'already occupied'):
                    with ledger_scratch():
                        self.fail('second claim acquired the scratch slot')
                self.assertEqual(marker.read_bytes(), b'owned')
                raise ValueError('fixture exception')
        self.assertFalse(folder.exists())


if __name__ == '__main__':
    unittest.main()
