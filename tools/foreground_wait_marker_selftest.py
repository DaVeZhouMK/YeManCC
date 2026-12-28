import json
from pathlib import Path
import unittest
from zipfile import ZipFile

from fixtures.sleep_residency.output_scope import fixture_temporary_directory

from log_lane_audit import audit_zip, native_explicit_detail_observation, native_foreground_lane_state
from verify_log_line_locator import verify_line

PROJECT = Path(__file__).absolute().parents[1]


class ForegroundWaitMarkerTest(unittest.TestCase):
    def test_port_wait_reason_alone_cannot_establish_helper_pending(self):
        event = 'native-foreground-isolation'
        wait = dict(event=event, phase='restore-wait', reason='port-refresh-pending')
        rows = [dict(wait, helperPending=True), dict(wait, helperPending=False),
                dict(wait, helperPending=0), dict(wait, helperPending=None), wait]
        member = 'native-lifecycle.log'
        with fixture_temporary_directory(PROJECT, prefix='ymcc-foreground-wait-', single_slot=True) as directory:
            path = Path(directory) / 'fixture.zip'
            with ZipFile(path, 'w') as z:
                z.writestr(member, ''.join(json.dumps(row) + '\n' for row in rows))
            report = audit_zip(path, {'baseEvents': [event]})['foregroundRefreshAttemptVolumeV1']
            group, = report['groups']
            flags = group['portWaitRowsByReportedHelperPendingV1']
            self.assertEqual({state: item['rows'] for state, item in flags.items()},
                             {'reported-true': 1, 'reported-false': 1, 'invalid': 2, 'not-recorded': 1})
            self.assertEqual(sum(item['bytes'] for item in flags.values()), group['retainedBytes'])
            self.assertEqual(group['qualifiedRows'], 0)  # A true flag is not an attempt identity.
            for item in flags.values():
                ref = item['firstRow']
                result = verify_line(path, report['archiveSha256'], member, ref['archiveEntryOccurrence'],
                                     ref['line'], ref['byteOffset'], ref['byteLength'], ref['rawLineSha256'])
                self.assertEqual(result['state'], 'verified-line-bytes')

    def test_terminal_volume_keeps_outcomes_and_original_line_bytes(self):
        event = 'native-foreground-isolation'
        complete = dict(event=event, phase='refresh-completed', reason='same-helper-terminal-receipt',
                        helperPending=False, helperExitCode=0, helperFailure='')
        failed = dict(complete, phase='refresh-failed', helperExitCode=5,
                      helperFailure='helper-terminal-nonzero-exit')
        invalid = dict(complete, helperExitCode=False)
        created = dict(failed, reason='same-helper-create-failure-durably-settled')
        member = 'native-lifecycle.log.1'
        rows = [(json.dumps(row) + sep).encode() for row, sep in
                ((complete, '\r\n'), (complete, '\n'), (failed, '\r\n'), (created, '\n'), (invalid, ''))]
        with fixture_temporary_directory(PROJECT, prefix='ymcc-foreground-wait-', single_slot=True) as directory:
            path = Path(directory) / 'fixture.zip'
            with ZipFile(path, 'w') as z:
                z.writestr(member, b''.join(rows))
            report = audit_zip(path, {'baseEvents': [event]})['foregroundRefreshAttemptVolumeV1']
            groups = {group['role']: group for group in report['groups']}
            terminal = groups['helper-terminal']
            self.assertEqual(terminal['retainedRows'], 4)
            self.assertNotIn('terminalRowsByReportedOutcomeV1', groups['helper-create-failure'])
            outcomes = terminal['terminalRowsByReportedOutcomeV1']
            self.assertEqual(sum(item['bytes'] for item in outcomes.values()), terminal['retainedBytes'])
            expected = {'reported-zero-exit': (2, len(rows[0]) + len(rows[1]), 1),
                        'reported-nonzero-exit': (1, len(rows[2]), 3),
                        'incomplete-terminal-fields': (1, len(rows[4]), 5)}
            self.assertEqual({key: (item['rows'], item['bytes'], item['firstRow']['line'])
                              for key, item in outcomes.items()}, expected)
            for item in outcomes.values():
                ref = item['firstRow']
                witness = verify_line(path, report['archiveSha256'], ref['member'], ref['archiveEntryOccurrence'],
                                      ref['line'], ref['byteOffset'], ref['byteLength'], ref['rawLineSha256'])
                self.assertEqual(witness['state'], 'verified-line-bytes')

    def test_deferred_virtual_work_volume_keeps_physical_lanes_and_marker_states(self):
        event = 'native-foreground-isolation'
        wait = dict(event=event, phase='virtual-work-deferred', reason='same-native-ownership-still-unresolved',
                    refreshFailed=False, helperPending=True, pid=37, sourceRoot='root',
                    writerProcessCreation100ns='134401866149618551',
                    nativeRefreshWriter=dict(attemptId='a', parentPid=37, childPid=100,
                        jobName='Local\\YMCC.Native.Refresh.a', phase='created-in-exact-job', reserved=True,
                        settled=False, writerFence='inherited-exclusive-owner-file-v1'))
        repeat = dict(wait, foregroundWaitRepeat=True)
        conflict = dict(repeat, refreshFailed=True)

        def wire(*rows):
            return b''.join((json.dumps(row) + '\r\n').encode() for row in rows)

        with fixture_temporary_directory(PROJECT, prefix='ymcc-foreground-wait-', single_slot=True) as directory:
            path = Path(directory) / 'fixture.zip'
            with ZipFile(path, 'w') as z:
                z.writestr('native-lifecycle.log', wire(wait))
                z.writestr('native-detail.log.1', wire(repeat, repeat, conflict))
            report = audit_zip(path, {'baseEvents': [event]})['foregroundRefreshAttemptVolumeV1']
            groups = {g['lane']: g for g in report['groups'] if g['role'] == 'virtual-work-waiting-for-native'}
            self.assertEqual(set(groups), {'resident', 'detail'})
            self.assertEqual(groups['detail']['distinctReportedAttempts'], 1)
            self.assertEqual(groups['detail']['exactRowCopiesAfterFirst'], 1)
            for lane, expected in (('resident', {'unmarked': 1}),
                                   ('detail', {'reported-repeat': 2, 'unverified-marker': 1})):
                group = groups[lane]
                counts = group['waitRowsByRepeatMarkerV1']
                self.assertEqual({key: item['rows'] for key, item in counts.items()}, expected)
                self.assertEqual(sum(item['bytes'] for item in counts.values()), group['retainedBytes'])
                for item in counts.values():
                    ref = item['firstRow']
                    witness = verify_line(path, report['archiveSha256'], ref['member'], ref['archiveEntryOccurrence'],
                                          ref['line'], ref['byteOffset'], ref['byteLength'], ref['rawLineSha256'])
                    self.assertEqual(witness['state'], 'verified-line-bytes')

    def test_repeat_cannot_override_failure_or_nonpending_helper(self):
        for event in ('native-foreground-isolation', 'msi-native-foreground-isolation'):
            for phase, reason in (('restore-wait', 'same-cycle-helper-still-live'),
                                  ('virtual-work-deferred', 'same-native-ownership-still-unresolved')):
                row = dict(event=event, phase=phase, reason=reason, foregroundWaitRepeat=True,
                           refreshFailed=False, helperPending=True)
                self.assertTrue(native_explicit_detail_observation(event, row))
                self.assertEqual(native_foreground_lane_state(event, row), ('reported-repeat-wait', False))
                for changes in (dict(refreshFailed=True), dict(refreshFailed=0), dict(refreshFailed=None),
                                dict(helperPending=False), dict(helperPending=1), dict(helperPending=None)):
                    with self.subTest(event=event, phase=phase, changes=changes):
                        candidate = dict(row, **changes)
                        self.assertFalse(native_explicit_detail_observation(event, candidate))
                        self.assertEqual(native_foreground_lane_state(event, candidate),
                                         ('wait-without-valid-repeat-marker', False))


if __name__ == '__main__':
    unittest.main()
