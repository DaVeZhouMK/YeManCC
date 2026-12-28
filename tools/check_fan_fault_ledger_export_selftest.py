from contextlib import contextmanager
from hashlib import sha256
import json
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

    def report(self, entries, budget=64, **options):
        with ledger_scratch() as folder:
            path = Path(folder) / 'test.zip'
            with warnings.catch_warnings():
                warnings.filterwarnings('ignore', 'Duplicate name:')
                with ZipFile(path, 'x', ZIP_DEFLATED) as archive:
                    for name, data in entries:
                        archive.writestr(name, data)
            return audit(path, budget, **options)

    def test_background_modes_stream_only_verified_complete_bounded_rows(self):
        def row(mode, event='oem.power-boundary', phase='entered', **extra):
            return json.dumps(dict(eventName=event, details=dict(state=phase, metadata=dict(
                owner='FanHost.HC.ProfileCallback', callSite='ApplyPowerProfile/Background',
                fanMode=mode)), **extra)).encode() + b'\n'

        first = b'\xef\xbb\xbf' + row('Software')
        marker = dict(contextScope='fan-power-boundary-terminal-v1', private='not-copied')
        sample = row('Hardware', 'oem.power-boundary-sample', 'scope-ended', context=marker)
        conflict = row('Hardware', context=marker)
        # The oversize line ends with a valid JSON fragment; it is still one ignored line.
        body = first + b' ' * 1024 + sample + b'{"x":1,"x":2}\n' + sample + conflict + row('private')[:-1]
        receipt = (f'hostFaultLedgerStatus=present\nhostFaultLedgerPacked=1\n'
                   f'hostFaultLedgerSize={len(body)}\nhostFaultLedgerSha256={sha256(body).hexdigest()}\n')
        key = 'backgroundSubmittedFanModesV1'
        with patch('check_fan_fault_ledger_export.MODE_LINE_LIMIT', 384):
            report = self.report([(MANIFEST, receipt), (LEDGER, body)], include_background_modes=True)
            mismatched = self.report([(MANIFEST, receipt), (LEDGER, body.replace(b'private', b'changed'))],
                                     include_background_modes=True)
        self.assertEqual((report['state'], report['budgetState']), ('receipt-bytes-match', 'over'))
        scan = report[key]
        self.assertEqual((scan['oversizedLinesSkipped'], scan['invalidCompleteRows'], scan['unterminatedTailSkipped']),
                         (1, 1, True))
        self.assertEqual(scan['byEvent'], {
            'oem.power-boundary': {'entered': {'Software': dict(rows=1, bytes=len(first)),
                                               'Hardware': dict(rows=1, bytes=len(conflict))}},
            'oem.power-boundary-sample': {'scope-ended': {'Hardware': dict(rows=1, bytes=len(sample))}}})
        self.assertEqual(scan['contextCoverageByEvent'], {
            'oem.power-boundary': {'entered': {'missing': dict(rows=1, rawRowBytes=len(first)),
                'scope-phase-conflict': dict(rows=1, rawRowBytes=len(conflict))}},
            'oem.power-boundary-sample': {'scope-ended': {
                'reported-compact-terminal': dict(rows=1, rawRowBytes=len(sample))}}})
        self.assertNotIn('not-copied', json.dumps(scan))
        self.assertEqual(mismatched['state'], 'receipt-byte-mismatch')
        self.assertNotIn(key, mismatched)

    def test_physical_ledger_byte_partition_includes_multichunk_tail(self):
        parts = [b'\xef\xbb\xbf{"eventName":"oem.power-boundary"}\r\n',
                 b'{"eventName":"private"}\n', b'{"eventName":[]}\n', b'[]\n',
                 b'a'*200 + b'\n', b'{"eventName":"oem.power-boundary"}\n', b'b'*201]
        for tail in (parts[-1], b'{}'):
            raw = b''.join(parts[:-1]) + tail
            receipt = (f'hostFaultLedgerStatus=present\nhostFaultLedgerPacked=1\n'
                       f'hostFaultLedgerSize={len(raw)}\nhostFaultLedgerSha256={sha256(raw).hexdigest()}\n')
            with patch('check_fan_fault_ledger_export.MODE_LINE_LIMIT', 64):
                report = self.report([(MANIFEST, receipt), (LEDGER, raw)], include_background_modes=True)
            view = report['backgroundSubmittedFanModesV1']['physicalVolumeV1']
            groups = view['byLabel']
            self.assertEqual((view['rows'],view['bytes']), (7,len(raw)))
            self.assertEqual(sum(v['rows'] for v in groups.values()),7)
            self.assertEqual(sum(v['bytes'] for v in groups.values()),len(raw))
            self.assertEqual(groups['oversized']['firstByteOffset'],sum(map(len,parts[:4])))
            self.assertEqual(groups['oversized']['rows'],2 if len(tail)>64 else 1)
            self.assertEqual('unterminated' in groups,len(tail)<=64)
            self.assertEqual(groups['oem.power-boundary']['bytes'],len(parts[0])+len(parts[5]))
            self.assertEqual(groups['other-object']['rows'],2)
            self.assertEqual(groups['invalid-json-object']['firstLine'],4)
            self.assertNotIn('private',json.dumps(view))

    def test_verified_previous_member_requires_exact_complete_prefix(self):
        def compare(old, new, *, bad_old=False, bad_new=False):
            with ledger_scratch() as folder:
                prior, current = folder/'alternate.zip', folder/'test.zip'
                for path, body, bad in ((prior,old,bad_old),(current,new,bad_new)):
                    digest = '0'*64 if bad else sha256(body).hexdigest()
                    receipt = (f'hostFaultLedgerStatus=present\nhostFaultLedgerPacked=1\n'
                               f'hostFaultLedgerSize={len(body)}\nhostFaultLedgerSha256={digest}\n')
                    with ZipFile(path, 'x', ZIP_DEFLATED) as archive:
                        archive.writestr(MANIFEST, receipt)
                        archive.writestr(LEDGER, body)
                with patch('check_fan_fault_ledger_export.MODE_LINE_LIMIT', 64):
                    return audit(current, 16, previous=prior)

        old = b'\xef\xbb\xbf{}\r\n' + b'x'*202 + b'\n'
        event = b'{"eventName":"oem.power-boundary"}\n'
        tail = event + b'bad\n' + b'z'*205 + b'\n{}'
        key = 'backgroundSubmittedFanModesV1'
        report = compare(old, old+tail)
        view = report[key]['previousLedgerV1']
        self.assertEqual(view['state'], 'exact-lf-prefix')
        self.assertEqual(report['budgetState'], 'over')
        self.assertEqual(report[key]['physicalVolumeV1']['rows'], 6)
        suffix = view['suffix']
        self.assertEqual((suffix['rows'], suffix['bytes']), (4,len(tail)))
        self.assertEqual(sum(g['bytes'] for g in suffix['byLabel'].values()), len(tail))
        self.assertEqual(suffix['byLabel']['oem.power-boundary'],
                         dict(rows=1,bytes=len(event),firstLine=3,firstByteOffset=len(old)))
        self.assertEqual(suffix['byLabel']['oversized']['rows'],1)
        self.assertEqual(suffix['byLabel']['unterminated']['bytes'],2)
        same = compare(old,old)[key]['previousLedgerV1']
        self.assertEqual(same['state'],'identical')
        self.assertEqual(same['suffix'],dict(rows=0,bytes=0,byLabel={}))
        for prior, current, expected in ((old, old[:-1], 'current-shorter'),
                (old, old.replace(b'x',b'y')+tail, 'prefix-mismatch'),
                (old[:-1], old+tail, 'not-lf-boundary'), (b'',old,'empty-prefix')):
            item = compare(prior,current)[key]['previousLedgerV1']
            self.assertEqual(item['state'],expected)
            self.assertNotIn('suffix',item)
        item = compare(old,old+tail,bad_old=True)[key]['previousLedgerV1']
        self.assertEqual(item['state'],'previous-unverified')
        self.assertNotIn('suffix',item)
        self.assertNotIn(key,compare(old,old+tail,bad_new=True))

    def test_boundary_cut_matches_across_prefix_without_recounting_history(self):
        from io import BytesIO
        from check_fan_fault_ledger_export import _background_mode_scan

        def row(n, end=False, instance='a'*32):
            scope = f'fan:37:{n}'
            meta = dict(operationId=scope, fanScope=scope, callSite='OpenHcDevice')
            details = dict(metadata=meta, state='scope-ended' if end else 'entered',
                           monotonicTick=105 if end else 100, durationMs=5)
            return json.dumps(dict(eventName='oem.power-boundary', schemaVersion=2,
                diagnosticSchemaVersion=1, processId=37, hostInstanceId=instance, details=details)).encode()+b'\n'

        old = row(1)+row(1,True)+row(2)+row(3)+row(3)+row(3)+row(4)
        new = row(2,True)+row(3,True)+row(4,True,'b'*32)+row(5)+row(5,True)+row(0)+row(6,True)+row(6)
        baseline = dict(state='receipt-bytes-match',memberBytes=len(old),memberSha256=sha256(old).hexdigest())

        def scan(data):
            report = _background_mode_scan(BytesIO(data),baseline)[2]['previousLedgerV1']
            return report['boundaryCutV1']

        self.assertEqual(scan(old)['byEvent'],{})
        result = scan(old+new)
        self.assertEqual(result['prefixLines'],7)
        view = result['byEvent']['oem.power-boundary']
        self.assertEqual((view['endpointRows'],view['unkeyedRows']),(8,1))
        self.assertEqual(view['spanning']['scopeStateCounts'],{'paired-in-order':1,'ambiguous':1})
        self.assertEqual(view['spanning']['firstWitnessLines']['paired-in-order'],[3,8])
        self.assertEqual(view['spanning']['firstSuffixLine'],8)
        self.assertEqual(view['suffixOnly']['scopeStateCounts'],{'terminal-only':1,'paired-in-order':1,'reversed':1})
        self.assertEqual(view['suffixOnly']['firstSuffixLine'],10)
        self.assertEqual(view['suffixOnly']['pairedTiming']['matchingByCallSite']['OpenHcDevice'],
                         dict(pairs=1,maxMs=5,maxLines=[11,12]))
        self.assertNotIn('a'*32,json.dumps(result))
        with patch('check_fan_fault_ledger_export.MODE_SCOPE_LIMIT',5):
            limited = scan(old+new)['byEvent']['oem.power-boundary']
        self.assertEqual(limited,dict(state='scope-limit-exceeded',endpointRows=8,unkeyedRows=1))

    def test_root_case_alias_cannot_certify_ledger(self):
        canonical = [(MANIFEST,self.receipt),(LEDGER,self.data)]
        for alias in (MANIFEST.upper(),LEDGER.upper()):
            report = self.report(canonical+[(alias,b'private')],include_background_modes=True)
            self.assertEqual(report['state'],'ambiguous-root-member')
            self.assertNotIn('backgroundSubmittedFanModesV1',report)

    def test_background_pairing_uses_lifetime_and_refuses_partial_counts_at_cap(self):
        def row(seq, phase, *, instance='a'*32, schema=2):
            scope = f'fan:37:{seq}'
            return json.dumps(dict(eventName='oem.power-boundary', schemaVersion=schema, diagnosticSchemaVersion=1,
                processId=37, hostInstanceId=instance, details=dict(state=phase, metadata=dict(
                    owner='FanHost.HC.ProfileCallback', callSite='ApplyPowerProfile/Background', fanMode='Software',
                    operationId=scope, fanScope=scope)))).encode() + b'\n'

        body = (row(1, 'entered') + row(1, 'scope-ended') + row(2, 'entered') +
                row(2, 'scope-ended', instance='b'*32) + row(3, 'entered', schema=True))
        receipt = (f'hostFaultLedgerStatus=present\nhostFaultLedgerPacked=1\n'
                   f'hostFaultLedgerSize={len(body)}\nhostFaultLedgerSha256={sha256(body).hexdigest()}\n')
        entries = [(MANIFEST, receipt), (LEDGER, body)]
        def pairing():
            scan = self.report(entries, include_background_modes=True)['backgroundSubmittedFanModesV1']
            return scan['boundaryPairingByEvent']['oem.power-boundary']

        result = pairing()
        self.assertEqual(result['scopeStateCounts'], {'paired-in-order': 1, 'entered-only': 1, 'terminal-only': 1})
        self.assertEqual(result['firstWitnessLines']['paired-in-order'], [1, 2])
        with patch('check_fan_fault_ledger_export.MODE_SCOPE_LIMIT', 2):
            capped = pairing()
        self.assertEqual(capped['state'], 'scope-limit-exceeded')
        self.assertIsNone(capped['scopeStateCounts'])

    def test_budget_is_uncompressed_and_inclusive(self):
        for budget, verdict in ((len(self.data), 'within'), (len(self.data) - 1, 'over')):
            with self.subTest(budget=budget):
                report = self.report([(MANIFEST, self.receipt), (LEDGER, self.data)], budget)
                self.assertEqual(report['state'], 'receipt-bytes-match')
                self.assertEqual(report['budgetState'], verdict)
                self.assertEqual(report['bytesOverBudget'], len(self.data) - budget)

    def test_sparse_duplicate_endpoint_blocks_mode_timing_credit_in_either_order(self):
        def row(phase, tick, tagged):
            metadata = dict(fanScope='fan:37:1', operationId='fan:37:1')
            if tagged:
                metadata.update(owner='FanHost.HC.ProfileCallback', callSite='ApplyPowerProfile/Background',
                                fanMode='Software')
            details = dict(state=phase, monotonicTick=tick, metadata=metadata)
            if phase == 'scope-ended':
                details['durationMs'] = 25
            return json.dumps(dict(eventName='oem.power-boundary', schemaVersion=2, diagnosticSchemaVersion=1,
                                   processId=37, hostInstanceId='a'*32, details=details)).encode() + b'\n'

        start, end, sparse = row('entered', 100, True), row('scope-ended', 125, True), row('scope-ended', 125, False)
        for body in (start + end, start + sparse + end, start + end + sparse):
            with self.subTest(body=body):
                receipt = (f'hostFaultLedgerStatus=present\nhostFaultLedgerPacked=1\n'
                           f'hostFaultLedgerSize={len(body)}\nhostFaultLedgerSha256={sha256(body).hexdigest()}\n')
                report = self.report([(MANIFEST, receipt), (LEDGER, body)], include_background_modes=True)
                scan = report['backgroundSubmittedFanModesV1']
                event = scan['boundaryPairingByEvent']['oem.power-boundary']
                self.assertEqual(scan['byEvent']['oem.power-boundary']['scope-ended']['Software']['rows'], 1)
                if body == start + end:
                    self.assertEqual(event['pairedTiming']['matchingByBackgroundSubmittedMode']['Software']['pairs'], 1)
                else:
                    self.assertEqual(event['scopeStateCounts'], {'ambiguous': 1})
                    self.assertNotIn('pairedTiming', event)

    def test_byte_mismatch(self):
        report = self.report([(MANIFEST, self.receipt), (LEDGER, self.data.replace(b'hc', b'xx'))])
        self.assertEqual(report['state'], 'receipt-byte-mismatch')

    def test_manifest_receipt_fields_require_real_lf_or_crlf(self):
        for separator in ('\n', '\r\n', '\r', '\x0b', '\x1e', '\x85', '\u2028', '\u2029'):
            with self.subTest(separator=repr(separator)):
                receipt = 'otherField=value' + separator + self.receipt.replace('\n', separator)
                result = self.report([(MANIFEST, receipt), (LEDGER, self.data)], include_background_modes=True)
                self.assertEqual(result['state'], 'receipt-bytes-match' if separator in ('\n', '\r\n') else 'receipt-not-reported')
                self.assertEqual('backgroundSubmittedFanModesV1' in result, separator in ('\n', '\r\n'))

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

    def test_missing_status_cannot_hide_partial_or_conflicting_receipt(self):
        canonical = 'hostFaultLedgerStatus=missing (file absent; NOT proof that no fault occurred)\n'
        for status, tail, with_ledger, state in (
                (canonical, '', False, 'reported-missing'),
                (canonical, '', True, 'receipt-member-conflict'),
                (canonical, 'hostFaultLedgerSize=0\n', False, 'receipt-invalid'),
                (canonical, f'hostFaultLedgerSha256={sha256(self.data).hexdigest()}\n', False, 'receipt-invalid'),
                (canonical, 'hostFaultLedgerSha256=error:read-failed\n', False, 'receipt-invalid'),
                (canonical.replace(')\n', '\n'), '', False, 'receipt-invalid'),
                (canonical.replace(')\n', ') trailing\n'), '', False, 'receipt-invalid')):
            with self.subTest(status=status, tail=tail, with_ledger=with_ledger):
                entries = [(MANIFEST, status + 'hostFaultLedgerPacked=0\n' + tail)]
                if with_ledger:
                    entries.append((LEDGER, self.data))
                report = self.report(entries, include_background_modes=True)
                self.assertEqual(report['state'], state)
                self.assertNotIn('backgroundSubmittedFanModesV1', report)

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
