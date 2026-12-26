"""ZIP fixtures for the field input preflight, with no product execution."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import os
import unittest
from unittest.mock import patch
import warnings
import zipfile

sys.dont_write_bytecode = True
if __name__ == '__main__':  # Bundled isolated Python omits the script directory.
    sys.path.insert(0, str(Path(__file__).absolute().parent))
from fixtures.sleep_residency.output_scope import bind_output_environment, fixture_temporary_directory

from check_log_field_inputs import (EXPORT_MANIFEST_NAME, FAN_PAYLOAD_IDENTITY, GATE_END, GATE_FOOTER, GATE_START,
                                    check_pair, check_win5_single, MODEL_MEMBER, check_recovery_field, export_gate_timeline, log_identity, package_identity,
                                    parse_cost_capture_window, parse_device_local_window, retained_gate_timeline_delta, retained_lane_evidence)
from verify_log_line_locator import verify_line
from route_log_field_returns import route_field_returns

OFF_FIELDS = b'detailedLogging=off\r\ndomainLogsVirtual=0\r\n'
ON_FIELDS = b'detailedLogging=on\ndomainLogsVirtual=1\n'


def timeline(*rows):
    return ('\r\n'.join((GATE_START, *rows, *GATE_FOOTER, GATE_END)) + '\r\n').encode('ascii')


# Run the real CLI entry, also with the bundled isolated Python and bytecode disabled.
FIELD_CLI = [sys.executable, '-B', str(Path(__file__).absolute().with_name('check_log_field_inputs.py'))]


class FieldInputTests(unittest.TestCase):
    def run_cli(self, command, **kwargs):
        env = os.environ.copy()
        bind_output_environment(self.directory, env)
        return subprocess.run(command, env=env, timeout=30, **kwargs)
    def test_tdp_resume_local_window_partitions_complete_rows_without_joining_pids(self):
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        row = dict(event='tdp.completed', source='resume', pid=37, readbackMatched='not-observed')
        stamps = ('2026-12-07T14:14:59.999', start, end, start + '+08:00')
        rows = [dict(row, time=stamp) for stamp in stamps] + [dict(row, pid=38, time=start)]
        raw = ''.join(json.dumps(item) + '\n' for item in rows).encode()
        field = self.make_zip('tdp-resume-window', [(EXPORT_MANIFEST_NAME, self.manifest()), ('tdp.log', raw)])
        receipt_file = self.directory / 'tdp-window-delivery.json'
        receipt_file.write_text(json.dumps(self.receipt), encoding='utf-8')
        command = [*FIELD_CLI,
                   '--package', str(self.package), '--receipt', str(receipt_file), '--high-off', str(field),
                   '--win5-single', '--retained-lane-evidence', '--tdp-resume-local-window', start, end]
        rejected = self.run_cli(command, capture_output=True, text=True)
        self.assertEqual(rejected.returncode, 2)
        run = self.run_cli(command + ['--tdp-resume-evidence'], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        report = json.loads(run.stdout)
        volume = next(m for m in report['retainedLaneEvidenceV1']['members'] if m['member'] == 'tdp.log')
        self.assertEqual(sum(g['rows'] for g in volume['tdpResumeReceiptVolumeV1']['groups']), 5)
        view = volume['tdpResumeLocalWindowV1']
        self.assertEqual((view['startLocal'], view['endLocalExclusive']), (start, end))
        self.assertEqual({(g['pidState'], g['timeState']): g['examples'][0]['location']['line']
                          for g in view['groups']}, {
            ('export-pid-only', 'before-window'): 1, ('export-pid-only', 'in-window'): 2,
            ('export-pid-only', 'at-or-after-window'): 3, ('export-pid-only', 'local-time-unqualified'): 4,
            ('different-reported-pid', 'in-window'): 5})
        self.assertEqual(sum(g['bytes'] for g in view['groups']), len(raw))

    def test_tdp_resume_opt_in_preserves_terminal_rows_without_instance_claim(self):
        completed = dict(event='tdp.completed', source='resume', pid=37, runId='ymcc:37:123',
                         operationId='tdp:456:1', hardwareCommandReturned='not-observed', readbackMatched=False)
        gate = dict(completed, event='tdp.lifecycle', lifecycleStep='power-write-gate', hardwareWritesAllowed=False)
        encode = lambda *rows: b''.join((json.dumps(row) + '\n').encode() for row in rows)
        field = self.make_zip('tdp-resume', [(EXPORT_MANIFEST_NAME, self.manifest()),
            ('tdp.log', b'\xef\xbb\xbf' + encode(*([completed] * 9), dict(completed, source='autofloat'), gate) + b'{'),
            ('tdp.log.1', encode(dict(completed, event='tdp.failed', pid=38),
                                 dict(completed, event='tdp.unverified', pid=True)))])
        receipt_path = self.directory / 'tdp-delivery.json'
        receipt_path.write_text(json.dumps(self.receipt), encoding='utf-8')
        command = [*FIELD_CLI,
                   '--package', str(self.package), '--receipt', str(receipt_path), '--high-off', str(field),
                   '--win5-single']
        rejected = self.run_cli(command + ['--tdp-resume-evidence'], capture_output=True, text=True)
        self.assertEqual(rejected.returncode, 2)
        run = self.run_cli(command + ['--retained-lane-evidence', '--tdp-resume-evidence'],
                             capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        report = json.loads(run.stdout)
        default = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True)
        self.assertFalse(any(m['member'].startswith('tdp') for m in default['retainedLaneEvidenceV1']['members']))
        members = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        active = members['tdp.log']
        self.assertEqual(active['coverageWarnings'], ['unterminated-tail'])
        terminal, lifecycle = active['tdpResumeReceiptVolumeV1']['groups']
        self.assertEqual((terminal['event'], terminal['pidState'], terminal['rows'], len(terminal['examples'])),
                         ('tdp.completed', 'export-pid-only', 9, 8))
        first = terminal['examples'][0]
        self.assertEqual((first['hardwareCommandReturned'], first['readbackMatched']), ('not-observed', False))
        self.assertEqual(lifecycle['lifecycleStep'], 'power-write-gate')
        self.assertIs(lifecycle['examples'][0]['hardwareWritesAllowed'], False)
        e = first['location']
        self.assertEqual(verify_line(field, e['archiveSha256'], e['member'], 0, e['line'], e['byteOffset'],
                                    e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')
        rotated = members['tdp.log.1']['tdpResumeReceiptVolumeV1']['groups']
        self.assertEqual([(g['event'], g['pidState']) for g in rotated],
                         [('tdp.failed', 'different-reported-pid'), ('tdp.unverified', 'pid-comparison-unavailable')])
        self.assertIsNone(rotated[0]['examples'][0]['runId'])
        self.assertEqual(members['tdp-detail.log']['state'], 'missing-member')

    def test_specialty_markers_are_read_from_verified_exe_without_changing_admission(self):
        topology = 'display-topology-request-result'
        rtss = 'rtss-stop-request-result'
        exe = b'x' * (1024**2 - 4) + b'\0' + topology.encode() + b'\0' + rtss.encode() + b'-other\0'
        native = hashlib.sha256(exe).hexdigest()
        package = self.make_zip('specialty-package', [('YeManCC/YeManCC.exe', exe)])
        receipt = dict(zipSha256=hashlib.sha256(package.read_bytes()).hexdigest(), nativeSha256=native)
        manifest = self.manifest().replace(self.native.upper().encode(), native.encode())
        field = self.make_zip('specialty-export', [(EXPORT_MANIFEST_NAME, manifest)])
        window = parse_device_local_window('2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000')
        report = check_win5_single(package, receipt, field, 'off', include_retained_lanes=True,
                                   topology_local_window=window, rtss_local_window=window)
        self.assertEqual(report['state'], 'candidate-win5-single-export')
        evidence = report['packageNativeReceiptMarkersV1']
        self.assertEqual((evidence['nativeSha256'], evidence['states']),
                         (native, {topology: 'present', rtss: 'not-found'}))

    def test_corrupt_members_do_not_discard_other_field_evidence(self):
        active, rotate, samples = 'native-lifecycle.log', 'native-lifecycle.log.1', 'virtual-gamepad-samples.log'
        start = '2026-12-07T14:15:00.000'
        row = dict(event='display-topology-request-result', schemaVersion=1, time=start, pid=37,
                   writerProcessCreation100ns='134409080606891189', stage='os-accepted-no-readback',
                   requestedTopology='extend', osSubmitted=True, osResult=0, topologyReadbackVerified=False)
        receipt = (json.dumps(row) + '\n').encode()
        before, after = b'{"marker":"unique-earlier"}\n', b'{"marker":"unique-later"}\n'
        bad_rotation = b'{"marker":"unique-rotated"}\n'
        off = self.make_zip('corrupt-member-off', [(EXPORT_MANIFEST_NAME, self.manifest()),
            (active, before), (samples, before)])
        on = self.make_zip('corrupt-member-on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS, tick='260')),
            (active, receipt), (rotate, bad_rotation), (samples, after)])
        data = on.read_bytes()
        for corrupt in (after, bad_rotation):
            self.assertEqual(data.count(corrupt), 1)
            data = data.replace(corrupt, b'!' + corrupt[1:], 1)
        on.write_bytes(data)

        single = check_win5_single(self.package, self.receipt, on, 'on', include_retained_lanes=True,
                                   topology_local_window=parse_device_local_window(start, '2026-12-07T14:15:01.000'))
        topology = single['displayTopologyLocalWindowV1']
        self.assertEqual(topology['state'], 'inconclusive-retained-evidence')
        self.assertEqual(topology['qualifiedRetainedRows'], 1)
        self.assertIsNone(topology['selectedRetainedReceipt'])
        self.assertIn('unreadable-member', next(m['coverageWarnings'] for m in topology['selectedMembers']
                                                if m['member'] == rotate))

        pair = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True)
        self.assertEqual(pair['state'], 'candidate-pair')
        delta = {m['member']: m for m in pair['retainedPairDeltaV1']['members']}
        self.assertEqual(delta[samples]['state'], 'unreadable-member')
        self.assertEqual(delta[samples]['unreadableExport'], 'later')
        self.assertNotIn('deltaBytes', delta[samples])
        self.assertEqual(delta[active]['rotationRecovery'], 'numbered-volume-unreadable')
        measured = {m['member']: m for m in pair['retainedLaneEvidenceV1']['on']['members']}
        self.assertEqual(measured[active]['state'], 'measured-retained-member')
        self.assertEqual(measured[samples]['state'], 'unreadable-member')

    def test_win5_steam_receipts_separate_writer_and_report_namespace(self):
        member = 'sleep-facts.log'
        writer = dict(writerPid=37, writerProcessCreation100ns='134409080606891189')
        kind = 'sleep-steam-input-resume-result'
        terminal = 'sleep-recovery-automatic-result'
        rows = [dict(writer, event=kind, details=dict(pid=99, created='18446744073709551615', generation=7,
                     configEpoch=2, requestDispatched=False, reason='steam-original-window-not-confirmed',
                     accepted=False, nativePreDispatchCancelled=True, gameInputVerified=False)),
                dict(writer, event=kind, details=dict(pid=99, created='18446744073709551616', requestDispatched=None)),
                dict(writer, event=kind, details=dict(pid=True, created='1', requestDispatched=1, accepted=1)),
                dict(writer, event=kind, requestDispatched=True, details={}),
                dict(writer, event=terminal, details=dict(feedbackSaved=True, attempts=dict(inputDispatches=0),
                                                          phase='blocked', reason='steam-overlay-focus-active-or-unknown'))]
        def encode(row):
            return (json.dumps(row) + '\n').encode()
        raw = b''.join(map(encode, rows))
        rotated = encode(dict(rows[0], writerProcessCreation100ns='134409080606891180'))
        field = self.make_zip('steam-receipts', [(EXPORT_MANIFEST_NAME, self.manifest()), (member, raw),
                                               (member + '.previous', rotated + encode(rows[0])[:-1])])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True)
        self.assertEqual(report['state'], 'candidate-win5-single-export')
        volumes = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        examples = volumes[member]['steamSleepReceiptVolumeV1']['examples']
        self.assertEqual([e['receiptState'] for e in examples], ['false', 'null', 'invalid', 'missing', 'true'])
        self.assertEqual((examples[0]['writerPid'], examples[0]['generation'], examples[0]['configEpoch']), (37, 7, 2))
        self.assertEqual(examples[0]['reportedGameTarget'], dict(pid=99, processCreated='18446744073709551615'))
        self.assertEqual(examples[0]['reportedInputFlags'], dict(accepted=False, nativePreDispatchCancelled=True,
                                                               gameInputVerified=False))
        self.assertEqual(examples[0]['reportedReason'], 'steam-original-window-not-confirmed')
        for invalid in examples[1:3]:
            self.assertNotIn('reportedGameTarget', invalid)
            self.assertNotIn('reportedInputFlags', invalid)
        self.assertEqual(examples[-1]['receiptField'], 'feedbackSaved')
        self.assertEqual(examples[-1]['reportedPhase'], 'blocked')
        self.assertEqual(examples[-1]['reportedReason'], 'steam-overlay-focus-active-or-unknown')
        self.assertEqual(examples[-1]['budgetedInputDispatches'], 0)
        self.assertEqual(examples[-1]['location']['rawLineSha256'], hashlib.sha256(encode(rows[-1])).hexdigest())
        rotation = volumes[member + '.previous']
        kept, = rotation['steamSleepReceiptVolumeV1']['examples']
        self.assertEqual(kept['reportedWriter'], 'same-pid-other-birth')
        self.assertEqual(rotation['coverageWarnings'], ['unterminated-tail'])

    def test_steam_sleep_examples_keep_current_writer_and_terminal_after_retained_history(self):
        member = 'sleep-facts.log'
        dispatch = 'sleep-steam-input-resume-result'
        terminal = 'sleep-recovery-automatic-result'
        writer = dict(writerPid=37, writerProcessCreation100ns='134409080606891189')
        current = dict(writer, event=dispatch, details=dict(requestDispatched=True, generation=9, configEpoch=3))
        saved = dict(writer, event=terminal, details=dict(feedbackSaved=False, attempts=dict(inputDispatches=2)))
        prior = dict(current, writerProcessCreation100ns='12')
        rows = [(json.dumps(row) + '\n').encode() for row in [prior] * 65 + [current] * 9 + [saved]]
        field = self.make_zip('steam-retained-history', [(EXPORT_MANIFEST_NAME, self.manifest()), (member, b''.join(rows))])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True)
        volume = next(m for m in report['retainedLaneEvidenceV1']['members'] if m['member'] == member)
        view = volume['steamSleepReceiptVolumeV1']
        self.assertEqual({(r['event'], r['reportedWriter']): r['rows'] for r in view['counts']},
                         {(dispatch, 'same-pid-other-birth'): 65, (dispatch, 'export-writer'): 9,
                          (terminal, 'export-writer'): 1})
        self.assertEqual(view['omittedExamples'], 58)
        self.assertEqual([e['location']['line'] for e in view['examples']],
                         [*range(1, 9), *range(66, 74), 75])
        self.assertEqual(view['examples'][8]['configEpoch'], 3)
        self.assertEqual(view['examples'][-1]['budgetedInputDispatches'], 2)
        for item in (view['examples'][8], view['examples'][-1]):
            e = item['location']
            self.assertEqual(verify_line(field, e['archiveSha256'], member, 0, e['line'], e['byteOffset'],
                                         e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_rtss_stop_receipts_separate_partial_and_inconsistent_rows(self):
        common = dict(event='rtss-stop-request-result', schemaVersion=1, pid=37, time='2026-12-07T14:15:00.000',
                      writerProcessCreation100ns='134409080606891189')
        target = dict(pid=46, processCreated='134409080606891191', attempted=True, requested=True, exited=True)
        success = dict(common, ok=True, reason='stopped', attempted=1, stopped=1, pending=0, error=0,
                       returnedTargets=1, omittedTargets=0, targets=[target])
        pending = dict(target, pid=47, attempted=False, requested=False, exited=False,
                       error=5, reason='process-unavailable')
        partial = dict(success, ok=False, reason='process-unavailable', error=5, pending=1,
                       returnedTargets=2, targets=[target, pending])
        refused = dict(common, ok=False, reason='power-changed', attempted=0, stopped=0, pending=0, error=1223,
                       returnedTargets=0, omittedTargets=0, targets=[])
        truncated = dict(success, attempted=17, stopped=17, returnedTargets=17, omittedTargets=1,
                         targets=[dict(target, pid=46+i) for i in range(16)])
        rows = [success, partial, refused, truncated, dict(partial, ok=True, reason='stopped'),
                dict(truncated, omittedTargets=0), dict(success, targets=[dict(target, processCreated='0')]),
                dict(success, attempted=2, stopped=2, returnedTargets=2, targets=[target, target]),
                dict(success, attempted=2, stopped=2, returnedTargets=2,
                     targets=[target, dict(target, processCreated='134409080606891192')]),
                dict(partial, targets=[target, dict(pending, error=True)]),
                dict(partial, targets=[target, dict(pending, reason={'untrusted': 'object'})])]
        raw = b''.join((json.dumps(row) + '\n').encode() for row in rows)
        field = self.make_zip('rtss-stop-receipts', [(EXPORT_MANIFEST_NAME, self.manifest()),
                                                    ('native-lifecycle.log', raw)])
        window = parse_device_local_window(common['time'], '2026-12-07T14:15:01.000')
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                   rtss_local_window=window)
        member = report['retainedLaneEvidenceV1']['members'][0]
        groups = member['selectedNativeReceipts']
        self.assertEqual({g['stage']: g['rows'] for g in groups}, {
            'handler-confirmed-stopped': 3, 'handler-not-confirmed-with-targets': 1,
            'handler-not-confirmed-no-target-receipt': 1, 'unqualified-receipt': 6})
        retained = member['rtssStopLocalWindowV1']['inWindowRows']
        self.assertEqual(retained[0]['targets'], [target])
        self.assertEqual(retained[1]['targets'], [target, pending])
        self.assertEqual(retained[3]['omittedTargets'], 1)
        self.assertEqual(len(retained[3]['targets']), 16)
        self.assertEqual(retained[7]['state'], 'in-window-unqualified')
        self.assertNotIn('targets', retained[7])
        self.assertEqual(retained[7]['location']['line'], 8)
        for index in (9, 10):
            self.assertEqual(retained[index]['state'], 'in-window-unqualified')
            self.assertNotIn('targets', retained[index])
            self.assertEqual(retained[index]['location']['line'], index + 1)

    def test_rtss_stop_window_uses_complete_original_rows_and_exact_writer(self):
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:10.000'
        active, rotated = 'native-lifecycle.log', 'native-lifecycle.log.1'
        common = dict(event='rtss-stop-request-result', schemaVersion=1, pid=37,
                      writerProcessCreation100ns='134409080606891189', time=start,
                      ok=False, reason='power-changed', attempted=0, stopped=0, pending=0, error=1223,
                      returnedTargets=0, omittedTargets=0, targets=[], ingressPowerBound=False,
                      requestedPowerPublicationRevision='18446744073709551615', ingressNoGamePowerGeneration=None)

        def raw(**changes):
            return (json.dumps(dict(common, **changes)) + '\r\n').encode('ascii')

        other_generation = raw(writerProcessCreation100ns='134409080606891180')
        row = raw()
        base = [(EXPORT_MANIFEST_NAME, self.manifest()), (active, other_generation + row + raw(time=end))]
        cases = [
            ('unique', base, 'one-retained-candidate'),
            ('bound-proof', base[:1] + [(active, raw(ingressPowerBound=True,
                                                    ingressNoGamePowerGeneration='7'))], 'one-retained-candidate'),
            ('multiple', base + [(rotated, row)], 'multiple-retained-candidates'),
            ('over-limit', base + [(rotated, row * 65)], 'multiple-retained-candidates'),
            ('inconsistent', base + [(rotated, raw(pending=1))], 'inconclusive-retained-evidence'),
            ('proof-without-bound-power', base + [(rotated, raw(ingressNoGamePowerGeneration='7'))],
             'inconclusive-retained-evidence'),
            ('revision-overflow', base + [(rotated, raw(requestedPowerPublicationRevision='18446744073709551616'))],
             'inconclusive-retained-evidence'),
            ('bound-power-without-revision', base + [(rotated, raw(ingressPowerBound=True,
                                                                 requestedPowerPublicationRevision=None))],
             'inconclusive-retained-evidence'),
            ('success-without-proof', base + [(rotated, raw(ingressPowerBound=True, ok=True, reason='already-stopped',
                                                          error=0))], 'inconclusive-retained-evidence'),
            ('unresolved', base + [(rotated, raw(writerProcessCreation100ns=None))], 'inconclusive-retained-evidence'),
            ('clock', base + [(rotated, raw(time=start + '+08:00'))], 'inconclusive-retained-evidence'),
            ('tail', base + [(rotated, row[:-1])], 'inconclusive-retained-evidence'),
            ('detail', base[:1] + [(active, raw(time=end)), ('native-detail.log', row)], 'inconclusive-retained-evidence'),
            ('wrong-build', [(EXPORT_MANIFEST_NAME, self.manifest().replace(self.native.upper().encode(), b'A' * 64)),
                             (active, row)], 'diagnostic-only-not-admitted'),
        ]
        for name, entries, expected in cases:
            with self.subTest(name=name):
                field = self.make_zip('rtss-window-' + name, entries)
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           rtss_local_window=parse_device_local_window(start, end))
                assessment = report['rtssStopLocalWindowV1']
                self.assertEqual(assessment['state'], expected)
                if expected != 'one-retained-candidate':
                    self.assertIsNone(assessment['selectedRetainedReceipt'])
                members = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
                if name == 'unique':
                    view = members[active]['rtssStopLocalWindowV1']
                    self.assertEqual(view['rowsByState'], {'writer-not-bound-to-export': 1,
                                                          'in-window-qualified': 1, 'at-or-after-window': 1})
                    receipt, = view['inWindowRows']
                    self.assertEqual(assessment['qualifiedRetainedRows'], 1)
                    self.assertEqual(assessment['selectedRetainedReceipt'], receipt)
                    self.assertEqual((receipt['reason'], receipt['error']), ('power-changed', 1223))
                    self.assertEqual(receipt['ingress'], dict(state='reported', ingressPowerBound=False,
                                      requestedPowerPublicationRevision='18446744073709551615',
                                      ingressNoGamePowerGeneration=None))
                    self.assertEqual(receipt['location'], dict(archiveSha256=hashlib.sha256(field.read_bytes()).hexdigest(),
                                     member=active, archiveEntryOccurrence=0, line=2, byteOffset=len(other_generation),
                                     byteLength=len(row), rawLineSha256=hashlib.sha256(row).hexdigest()))
                if name == 'over-limit':
                    view = members[rotated]['rtssStopLocalWindowV1']
                    self.assertEqual((view['rowsByState']['in-window-qualified'], len(view['inWindowRows']),
                                      view['inWindowRowsBeyondLimit']), (65, 64, 1))
                if name == 'bound-proof':
                    receipt, = members[active]['rtssStopLocalWindowV1']['inWindowRows']
                    self.assertEqual(receipt['ingress'], dict(state='reported', ingressPowerBound=True,
                                      requestedPowerPublicationRevision='18446744073709551615',
                                      ingressNoGamePowerGeneration='7'))

    def test_display_topology_receipt_remains_low_frequency_and_unverified(self):
        name = 'native-lifecycle.log'
        common = dict(event='display-topology-request-result', schemaVersion=1, topologyReadbackVerified=False,
                      pid=37, writerProcessCreation100ns='134409080606891189')
        cases = [('invalid-request', False, None), ('power-refused-before-submit', False, None),
                 ('receipt-retired-after-submit', True, 0), ('os-rejected', True, 87),
                 ('os-accepted-no-readback', True, 0), ('os-accepted-no-readback', True, 87)]
        rows = [dict(common, stage=stage, osSubmitted=submitted, osResult=result)
                for stage, submitted, result in cases]
        raw = b''.join((json.dumps(row) + '\n').encode() for row in rows)
        field = self.make_zip('topology-receipts', [(EXPORT_MANIFEST_NAME, self.manifest()), (name, raw)])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True)
        lanes = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        groups = lanes[name]['selectedNativeReceipts']
        self.assertEqual({g['stage'] for g in groups}, {r[0] for r in cases} | {'unrecognized-stage'})
        self.assertEqual(sum(g['rows'] for g in groups), 6)

    def test_strict_high_pair_requires_both_running_markers_and_keeps_legacy_path(self):
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_AVAILABILITY, RUNNING_NATIVE_SCOPE
        marker = NATIVE_BUILD_MARKER + 'd' * 64
        exe = marker.encode() + b'\0'
        self.native = hashlib.sha256(exe).hexdigest()
        base = [('YeManCC/YeManCC.exe', exe)]
        sidecar = dict(schema='ymcc.native-build-identity.v1', nativeSha256=self.native, nativeBuildId='d'*64)
        declared = self.make_zip('strict-declared', base)
        legacy = self.make_zip('strict-legacy', [*base, ('YeManCC/native-build-identity.json', json.dumps(sidecar))])
        declared_pin = dict(zipSha256=hashlib.sha256(declared.read_bytes()).hexdigest(), nativeSha256=self.native, nativeBuildId='d'*64)
        legacy_pin = dict(zipSha256=hashlib.sha256(legacy.read_bytes()).hexdigest(), nativeSha256=self.native)

        def field(name, detail, ordinal, value, *, bad_writer=False, lane_rows=()):
            manifest = self.manifest(ordinal, detail=detail)
            op = json.loads(next(line.split(b'=',1)[1] for line in manifest.splitlines() if line.startswith(b'exportOperation=')))
            entries = [(EXPORT_MANIFEST_NAME,manifest)]
            if value is not None:
                entries.append((RUNNING_NATIVE_AVAILABILITY, json.dumps(dict(schemaVersion=1,
                    evidenceScope='discovery-before-snapshot-not-packed-byte-proof', files=[], exportOperation=op,
                    runningNativeBuild=dict(schemaVersion=1, writerPid=37, evidenceScope=RUNNING_NATIVE_SCOPE,
                    markerKnown=True, compiledMarker=value,
                    writerProcessCreation100ns='1' if bad_writer else op['writerProcessCreation100ns'])))))
            return self.make_zip(name, [*entries, *lane_rows])

        off = field('strict-off', OFF_FIELDS, '1', marker)
        on = field('strict-on', ON_FIELDS, '2', marker)
        no = field('strict-unreported', ON_FIELDS, '2', None)
        other = field('strict-wrong', ON_FIELDS, '2', NATIVE_BUILD_MARKER+'e'*64)
        late = field('strict-wrong-birth', ON_FIELDS, '2', marker, bad_writer=True)
        for package, pin, reference in ((declared, declared_pin, 'verified-receipt-and-embedded-exe'),
                                        (legacy, legacy_pin, 'verified-package-sidecar-and-embedded-exe')):
            for arm, expected in ((on,True),(no,False),(other,False),(late,False)):
                with self.subTest(package=package.name, arm=arm.name):
                    pair = check_pair(package,pin,off,arm,include_retained_lanes=True,require_running_build=True)
                    gate = pair['runningBuildGateV1']
                    self.assertTrue(gate['offSameWriterMarkerMatches'])
                    self.assertEqual(gate['onSameWriterMarkerMatches'], expected)
                    self.assertEqual(gate['packageReference']['state'],reference)
                    self.assertEqual(pair['state'],'candidate-pair' if expected else 'not-admitted')
                    self.assertEqual('retainedPairDeltaV1' in pair,expected)
                    blockers = pair['virtualPairOptimizationReviewV1']['blockers']
                    self.assertNotIn('running-build-verification-not-requested', blockers)
                    self.assertNotIn('off:running-build-not-verified', blockers)
                    self.assertEqual('on:running-build-not-verified' in blockers, not expected)
                    single = check_win5_single(package,pin,arm,'on',require_running_build=True)
                    self.assertEqual(single['state'],'candidate-win5-single-export' if expected else 'not-admitted')
            self.assertEqual(check_pair(package,pin,off,no)['state'],'candidate-pair')
        def observed(event, stamp):
            return json.dumps(dict(event=event, time=stamp, writerEnvelopeSchema=1, writerPid=37,
                                   writerProcessCreation100ns='134409080606891189')) + '\n'

        lower, middle, upper = ('2026-12-06T01:49:00.000', '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000')
        observed_off = field('strict-observed-off', OFF_FIELDS + timeline('2026-12-06T01:48:59.000 off settings-save pid=37'),
                             '1', marker, lane_rows=[('virtual-gamepad.log', observed('input-signal-activity', lower))])
        observed_on = field('strict-observed-on', ON_FIELDS + timeline('2026-12-06T01:49:59.000 on settings-save pid=37'),
                            '2', marker, lane_rows=[('virtual-gamepad.log', observed('input-signal-activity', middle)),
                                                   ('virtual-gamepad-samples.log', observed('input-idle-window', middle))])
        verified = check_pair(declared, declared_pin, observed_off, observed_on, include_retained_lanes=True,
                              require_running_build=True, off_virtual_local_window=parse_device_local_window(lower, middle),
                              on_virtual_local_window=parse_device_local_window(middle, upper))
        review = verified['virtualPairOptimizationReviewV1']
        self.assertEqual((review['state'], review['blockers']), ('manual-field-review-required', []))
        with self.assertRaisesRegex(ValueError,'no verifiable running marker'):
            check_pair(declared,{k:v for k,v in declared_pin.items() if k!='nativeBuildId'},off,on,require_running_build=True)
        with self.assertRaisesRegex(ValueError,'not present in the package EXE'):
            check_pair(declared,dict(declared_pin,nativeBuildId='f'*64),off,on,require_running_build=True)

    def test_low_frequency_topology_and_rtss_require_running_identity_not_high_labels(self):
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_AVAILABILITY, RUNNING_NATIVE_SCOPE
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        window = parse_device_local_window(start, end)
        marker = NATIVE_BUILD_MARKER + ('b' * 64)
        birth = '134409080606891189'
        common = dict(schemaVersion=1, pid=37, writerProcessCreation100ns=birth, time=start)
        cases = (
            ('displayTopologyLocalWindowV1', 'topology_local_window',
             dict(common, event='display-topology-request-result', stage='invalid-request',
                  topologyReadbackVerified=False, osSubmitted=False, osResult=None, requestedTopology=None)),
            ('rtssStopLocalWindowV1', 'rtss_local_window',
             dict(common, event='rtss-stop-request-result', ok=False, reason='power-changed',
                  attempted=0, stopped=0, pending=0, error=1223, returnedTargets=0, omittedTargets=0, targets=[])),
        )
        for view, param, row in cases:
            exe = marker.encode()+b'\0'+row['event'].encode()+b'\0'
            self.native = hashlib.sha256(exe).hexdigest()
            package = self.make_zip('low-mode-package', [('YeManCC/YeManCC.exe', exe)])
            pin = dict(zipSha256=hashlib.sha256(package.read_bytes()).hexdigest(), nativeSha256=self.native,
                       nativeBuildId='b' * 64)
            body = (json.dumps(row)+'\n').encode()
            for detail, observed_marker, matching, expected in (
                (b'', marker, True, 'candidate-win5-low-frequency-export'),
                (ON_FIELDS, marker, True, 'candidate-win5-low-frequency-export'),
                (OFF_FIELDS, marker, True, 'candidate-win5-low-frequency-export'),
                (OFF_FIELDS, NATIVE_BUILD_MARKER + 'c'*64, False, 'not-admitted'),
                (OFF_FIELDS, None, False, 'not-admitted'),
            ):
                with self.subTest(event=row['event'], detail=detail, marker=observed_marker):
                    manifest = self.manifest(detail=detail)
                    op = json.loads(next(line.split(b'=',1)[1] for line in manifest.splitlines()
                                         if line.startswith(b'exportOperation=')))
                    src = dict(schemaVersion=1, evidenceScope='discovery-before-snapshot-not-packed-byte-proof',
                               files=[], exportOperation=op, runningNativeBuild=dict(schemaVersion=1, writerPid=37,
                               writerProcessCreation100ns=birth, evidenceScope=RUNNING_NATIVE_SCOPE,
                               markerKnown=True, compiledMarker=observed_marker))
                    members = [(EXPORT_MANIFEST_NAME,manifest), ('native-lifecycle.log',body)]
                    if observed_marker is not None:
                        members.append((RUNNING_NATIVE_AVAILABILITY,json.dumps(src)))
                    field = self.make_zip('low-mode-field', members)
                    report = check_win5_single(package,pin,field,None,include_retained_lanes=True,**{param:window})
                    self.assertEqual(report['state'],expected)
                    self.assertIsNone(report['labeledHigh'])
                    self.assertFalse(report['highFrequencyLabelRequired'])
                    self.assertIsNone(report['timelineCompatibleWithAdmission'])
                    self.assertNotIn('exportVirtualDetailLabelCheck', report['fieldExport'])
                    self.assertEqual(report[view]['state'], 'one-retained-candidate' if matching else 'diagnostic-only-not-admitted',
                                     report[view]['selectionBlockersV1'])
                    self.assertEqual(report[view]['selectedRetainedReceipt'] is not None,matching)
            with self.assertRaisesRegex(ValueError,'one topology or RTSS window'):
                check_win5_single(package,pin,field,None,include_retained_lanes=True,
                                  topology_local_window=window,rtss_local_window=window)
            with self.assertRaisesRegex(ValueError,'requires a declared Native build marker'):
                check_win5_single(package,dict(pin,nativeBuildId=None),field,None,include_retained_lanes=True,**{param:window})

    def test_topology_window_preserves_raw_lines_and_separates_rotations(self):
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:10.000'
        window = parse_device_local_window(start, end)
        action = (start + '+08:00', end + '+08:00')
        snapshots = tuple(self.directory / f'topology-{phase}.json' for phase in ('before', 'after'))
        path = dict(sourceAdapter='00000000:00000001', targetAdapter='00000000:00000001',
                    sourceId=0, targetId=1, outputTechnology=5, pathFlags=1, targetAvailable=True)
        for file, phase, stamp, paths in zip(snapshots, ('before', 'after'), action, ([], [path])):
            file.write_text(json.dumps(dict(schemaVersion=1, phase=phase, startedLocal=stamp, finishedLocal=stamp,
                state='no-desktop-displays-reported', displays=[], activePathReadbackV1=dict(win32Result=0,
                    state='reported-active-paths' if paths else 'no-active-paths-reported', paths=paths))), encoding='utf-8')
        common = dict(event='display-topology-request-result', schemaVersion=1, topologyReadbackVerified=False,
                      pid=37, writerProcessCreation100ns='134409080606891189', stage='os-accepted-no-readback',
                      osSubmitted=True, osResult=0, requestedTopology='extend', time=start,
                      capturedPowerGeneration='7', capturedPowerPublicationRevision='18446744073709551615')

        def raw(**overrides):
            return (json.dumps(dict(common, **overrides)) + '\r\n').encode('ascii')

        active, rotated = 'native-lifecycle.log', 'native-lifecycle.log.1'
        earlier = raw(time='2026-12-07T14:14:59.999')
        kept = raw()
        after = raw(time=end)
        stale_writer = raw(writerProcessCreation100ns='134409080606891180')
        base = [(EXPORT_MANIFEST_NAME, self.manifest()), (active, earlier + kept + after + stale_writer)]
        cases = [
            ('unique', base, 'one-retained-candidate'),
            ('multiple', base + [(rotated, kept)], 'multiple-retained-candidates'),
            ('legacy-alias', base[:1] + [(active, earlier), (active + '.prev', kept)], 'one-retained-candidate'),
            ('legacy-alias-overlap', base + [(active + '.previous', kept)], 'multiple-retained-candidates'),
            ('contradiction', base + [(rotated, raw(osResult=87))], 'inconclusive-retained-evidence'),
            ('submitted-without-power', base + [(rotated, raw(capturedPowerGeneration=None,
                                                               capturedPowerPublicationRevision=None))],
             'inconclusive-retained-evidence'),
            ('partial-power', base + [(rotated, raw(capturedPowerPublicationRevision=None))],
             'inconclusive-retained-evidence'),
            ('overflow-power', base + [(rotated, raw(capturedPowerPublicationRevision='18446744073709551616'))],
             'inconclusive-retained-evidence'),
            ('refused-before-capture', base[:1] + [(active, raw(stage='power-refused-before-submit',
                 osSubmitted=False, osResult=None, capturedPowerGeneration=None, capturedPowerPublicationRevision=None))],
             'one-retained-candidate'),
            ('refused-after-capture', base[:1] + [(active, raw(stage='power-refused-before-submit',
                 osSubmitted=False, osResult=None))], 'one-retained-candidate'),
            ('os-rejected', base[:1] + [(active, raw(stage='os-rejected', osResult=87))], 'one-retained-candidate'),
            ('retired-after-submit', base[:1] + [(active, raw(stage='receipt-retired-after-submit'))],
             'one-retained-candidate'),
            ('unqualified-clock', base + [(rotated, raw(time=start + '+08:00'))], 'inconclusive-retained-evidence'),
            ('unresolved-writer', base + [(rotated, raw(writerProcessCreation100ns=None))],
             'inconclusive-retained-evidence'),
            ('parse-rejected', base + [(rotated, b'{not-json}\n')], 'inconclusive-retained-evidence'),
            ('ambiguous-rotation', base + [(rotated, kept), (rotated, kept)], 'inconclusive-retained-evidence'),
            ('unclosed-tail', base + [(rotated, kept[:-1])], 'inconclusive-retained-evidence'),
            ('empty-window', [(EXPORT_MANIFEST_NAME, self.manifest()), (active, earlier + after)],
             'no-retained-candidate'),
            ('wrong-build', [(EXPORT_MANIFEST_NAME, self.manifest().replace(self.native.upper().encode(), b'A' * 64)),
                             (active, kept)], 'diagnostic-only-not-admitted'),
        ]
        for name, entries, expected in cases:
            with self.subTest(name=name):
                field = self.make_zip(name, entries)
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           topology_local_window=window, topology_expected_mode='extend',
                                           topology_snapshots=snapshots, topology_action_window=action)
                snapshot = report['displayTopologySnapshotEvidenceV1']
                self.assertEqual(snapshot['state'], 'comparable-snapshots-bracket-reported-window')
                self.assertEqual(snapshot['comparison']['activePaths']['added'], [path])
                self.assertEqual(snapshot['comparison']['before']['sha256'], hashlib.sha256(snapshots[0].read_bytes()).hexdigest())
                boundary = report['displayTopologyReceiptSnapshotBoundaryV1']
                expected_boundary = {
                    'unique': 'os-accepted-independent-change-reported',
                    'legacy-alias': 'os-accepted-independent-change-reported',
                    'refused-before-capture': 'review-power-refusal-before-os',
                    'refused-after-capture': 'review-power-refusal-before-os',
                    'retired-after-submit': 'review-retired-receipt-with-os-call',
                    'os-rejected': 'review-os-rejection',
                }.get(name, 'review-retained-receipt-selection')
                self.assertEqual(boundary['state'], expected_boundary)
                self.assertFalse(boundary['physicalTopologyProven'] or boundary['sameRequestProven'])
                self.assertEqual(boundary['independentViewStates']['activePaths'], 'changed-reported-observation')
                assessment = report['displayTopologyLocalWindowV1']
                self.assertEqual(assessment['state'], expected)
                decision = assessment['nextEvidenceDecisionV1']
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['physicalTopologyProven'] or decision['pageOutcomeProven'])
                self.assertEqual(decision['state'], {
                    'unique': 'review-independent-screen-and-page-result',
                    'legacy-alias': 'review-independent-screen-and-page-result',
                    'refused-before-capture': 'review-existing-low-frequency-topology-terminal',
                    'refused-after-capture': 'review-existing-low-frequency-topology-terminal',
                    'retired-after-submit': 'review-existing-low-frequency-topology-terminal',
                    'os-rejected': 'review-existing-low-frequency-topology-terminal',
                    'wrong-build': 'collect-qualified-topology-build',
                }.get(name, 'review-low-frequency-receipt-selection'))
                comparison = assessment['operatorModeComparisonV1']
                self.assertEqual(comparison['state'], 'matches-operator-mode' if expected == 'one-retained-candidate'
                                 else 'not-comparable')
                if comparison['state'] == 'matches-operator-mode':
                    self.assertEqual(comparison['location']['member'], active + '.prev' if name == 'legacy-alias' else active)
                    self.assertEqual(assessment['qualifiedRetainedRows'], 1)
                    self.assertEqual(assessment['selectedRetainedReceipt']['location'], comparison['location'])
                else:
                    self.assertIsNone(assessment['selectedRetainedReceipt'])
                if name == 'unique':
                    for mode, expected_next in (
                            (None, 'collect-reported-requested-topology-mode'),
                            ('extend', 'collect-independent-screen-and-page-observations')):
                        without_snapshots = check_win5_single(self.package, self.receipt, field, 'off',
                            include_retained_lanes=True, topology_local_window=window, topology_expected_mode=mode)
                        self.assertNotIn('displayTopologyReceiptSnapshotBoundaryV1', without_snapshots)
                        self.assertEqual(without_snapshots['displayTopologyLocalWindowV1']['nextEvidenceDecisionV1']['state'],
                                         expected_next)
                    # Same OS receipt, but neither independent view changes. This is
                    # not a failed topology: the requested mode may already be active.
                    unchanged = self.directory / 'topology-after-unchanged.json'
                    unchanged.write_text(snapshots[1].read_text(encoding='utf-8').replace(
                        '"state": "reported-active-paths", "paths": ' + json.dumps([path]),
                        '"state": "no-active-paths-reported", "paths": []'), encoding='utf-8')
                    no_change = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                        topology_local_window=window, topology_expected_mode='extend',
                        topology_snapshots=(snapshots[0], unchanged), topology_action_window=action)
                    self.assertEqual(no_change['displayTopologyReceiptSnapshotBoundaryV1']['state'],
                                     'os-accepted-no-independent-change-observed')
                    clock_unqualified = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                        topology_local_window=window, topology_expected_mode='extend', topology_snapshots=snapshots)
                    self.assertEqual(clock_unqualified['displayTopologyReceiptSnapshotBoundaryV1']['state'],
                                     'os-accepted-independent-snapshots-not-qualified')
                    receipt_file = self.directory / 'topology-mode-delivery.json'
                    receipt_file.write_text(json.dumps(self.receipt), encoding='utf-8')
                    command = [*FIELD_CLI,
                               '--package', str(self.package), '--receipt', str(receipt_file),
                               '--win5-single', '--high-off', str(field), '--retained-lane-evidence',
                               '--topology-expected-mode', 'clone']
                    missing_window = self.run_cli(command, capture_output=True, text=True)
                    self.assertEqual(missing_window.returncode, 2)
                    run = self.run_cli(command + ['--topology-local-window', start, end,
                                         '--topology-snapshots', *map(str, snapshots),
                                         '--topology-action-window', *action],
                                         capture_output=True, text=True)
                    self.assertEqual(run.returncode, 0, run.stderr)
                    cli_report = json.loads(run.stdout)
                    self.assertEqual(cli_report['displayTopologySnapshotEvidenceV1']['comparison'], snapshot['comparison'])
                    conflict = cli_report['displayTopologyLocalWindowV1']['operatorModeComparisonV1']
                    self.assertEqual(conflict['state'], 'receipt-mode-conflict')
                    self.assertEqual(conflict['operatorRequestedTopology'], 'clone')
                    self.assertEqual(conflict['receiptRequestedTopology'], 'extend')
                    self.assertEqual(conflict['location'], comparison['location'])
                    self.assertEqual(cli_report['displayTopologyReceiptSnapshotBoundaryV1']['state'],
                                     'review-operator-and-receipt-mode-conflict')
                    self.assertEqual(cli_report['displayTopologyLocalWindowV1']['nextEvidenceDecisionV1']['state'],
                                     'review-operator-and-receipt-mode-conflict')
                    for action_override, warning in (
                            ((start.replace('.000', '.0000001') + '+08:00', action[1]),
                             'action-wall-bounds-do-not-match-native-window'),
                            ((start + '+09:00', end + '+09:00'), 'snapshot-offset-does-not-match-action-window'),
                    ):
                        review = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                            topology_local_window=window, topology_snapshots=snapshots, topology_action_window=action_override)
                        evidence = review['displayTopologySnapshotEvidenceV1']
                        self.assertEqual(evidence['state'], 'review-required')
                        self.assertIn(warning, evidence['warnings'])
                        self.assertEqual(evidence['comparison']['activePaths']['added'], [path])
                        self.assertEqual(review['displayTopologyLocalWindowV1']['selectedRetainedReceipt'],
                                         assessment['selectedRetainedReceipt'])

                    after_snapshot = json.loads(snapshots[1].read_bytes())
                    for local_case, offset, adjusted_stamp, expected_warnings in (
                            ('boundary', '+08:00', end, []),
                            ('overlap', '+08:00', '2026-12-07T14:15:09.9999999',
                             ['after-snapshot-started-before-window-end']),
                            ('different-offset', '+07:00', end, ['snapshot-utc-offsets-differ']),
                    ):
                        after_file = self.directory / f'topology-local-{local_case}.json'
                        after_file.write_text(json.dumps(dict(after_snapshot, startedLocal=adjusted_stamp + offset,
                            finishedLocal=end + offset)), encoding='utf-8')
                        review = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                            topology_local_window=window, topology_snapshots=(snapshots[0], after_file))
                        evidence = review['displayTopologySnapshotEvidenceV1']
                        self.assertEqual(evidence['state'], 'review-required' if expected_warnings else
                                         'action-window-not-supplied')
                        local = evidence['deviceLocalWindowCheckV1']
                        self.assertEqual(local['state'], 'review-required' if expected_warnings else
                                         'snapshots-bracket-device-local-window')
                        self.assertEqual(local['warnings'], expected_warnings)
                        self.assertEqual(evidence['warnings'], expected_warnings)
                        self.assertEqual(evidence['comparison']['activePaths']['added'], [path])
                        self.assertEqual(review['displayTopologyLocalWindowV1']['selectedRetainedReceipt'],
                                         assessment['selectedRetainedReceipt'])
                    failure = self.directory / 'topology-query-failed.json'
                    failure.write_text(json.dumps(dict(after_snapshot, startedLocal='2026-12-07T14:15:09.999+08:00',
                        activePathReadbackV1=dict(state='query-failed', win32Result=5))), encoding='utf-8')
                    malformed = self.directory / 'topology-query-malformed.json'
                    malformed.write_text(json.dumps(dict(after_snapshot, activePathReadbackV1=[])), encoding='utf-8')
                    for after_file, expected_state, expected_warnings in (
                            (failure, 'review-required', ['after-snapshot-started-before-window-end', 'activePaths-not-comparable']),
                            (malformed, 'review-required', ['activePaths-not-comparable']),
                            (self.directory / 'missing-snapshot.json', 'snapshot-input-unusable', []),
                    ):
                        review = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                            topology_local_window=window, topology_snapshots=(snapshots[0], after_file),
                            topology_action_window=action)
                        evidence = review['displayTopologySnapshotEvidenceV1']
                        self.assertEqual((evidence['state'], evidence['warnings']), (expected_state, expected_warnings))
                        self.assertEqual(review['displayTopologyLocalWindowV1']['state'], 'one-retained-candidate')
                        if after_file == malformed:
                            diff = evidence['comparison']
                            self.assertEqual(diff['desktop']['state'], 'unchanged-reported-observation')
                            self.assertEqual(diff['activePaths']['issues'], [dict(phase='after', error='invalid active path view')])
                members = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
                view = members[active]['displayTopologyLocalWindowV1']
                if name == 'unique':
                    self.assertEqual(view['rowsByState'], {'before-window': 1, 'in-window-qualified': 1,
                                                          'at-or-after-window': 1, 'writer-not-bound-to-export': 1})
                    row, = view['inWindowRows']
                    self.assertEqual((row['timeLocal'], row['requestedTopology']), (start, 'extend'))
                    self.assertEqual(row['capturedPower'], dict(state='reported', capturedPowerGeneration='7',
                                     capturedPowerPublicationRevision='18446744073709551615'))
                    self.assertEqual(row['location']['line'], 2)
                    self.assertEqual(row['location']['byteOffset'], len(earlier))
                    self.assertEqual(row['location']['rawLineSha256'], hashlib.sha256(kept).hexdigest())
                if name == 'multiple':
                    self.assertEqual(members[rotated]['displayTopologyLocalWindowV1']['inWindowRows'][0]
                                     ['location']['member'], rotated)
                if name.startswith('legacy-alias'):
                    alias = active + ('.prev' if name == 'legacy-alias' else '.previous')
                    row, = members[alias]['displayTopologyLocalWindowV1']['inWindowRows']
                    self.assertEqual(row['location']['member'], alias)
                if name.startswith('refused-'):
                    row, = view['inWindowRows']
                    self.assertFalse(row['osSubmitted'])
                    self.assertEqual(row['capturedPower']['state'], 'not-captured' if name == 'refused-before-capture'
                                     else 'reported')
                if name == 'retired-after-submit':
                    row, = view['inWindowRows']
                    self.assertEqual((row['stage'], row['osSubmitted'], row['osResult'], row['topologyReadbackVerified']),
                                     ('receipt-retired-after-submit', True, 0, False))
                if name == 'submitted-without-power':
                    row, = members[rotated]['displayTopologyLocalWindowV1']['inWindowRows']
                    self.assertEqual((row['state'], row['capturedPower']['state'], row['osResult']),
                                     ('in-window-unqualified', 'unqualified', 0))

    def test_rtss_operator_observed_target_does_not_use_pid_alone_or_assume_full_list(self):
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        window = parse_device_local_window(start, end)
        active = 'native-lifecycle.log'
        target = dict(pid=70, processCreated='18446744073709551615', attempted=True, requested=True, exited=True)
        row = dict(schemaVersion=1, pid=37, writerProcessCreation100ns='134409080606891189', time=start,
                   event='rtss-stop-request-result', ok=True, reason='stopped', attempted=1, stopped=1,
                   pending=0, error=0, returnedTargets=1, omittedTargets=0, targets=[target])
        truncated = dict(row, attempted=17, stopped=17, returnedTargets=17, omittedTargets=1,
                         targets=[dict(target, pid=pid) for pid in range(70, 86)])
        encode = lambda value: (json.dumps(value) + '\n').encode()
        ordinary, partial, multiple = [self.make_zip(name, [(EXPORT_MANIFEST_NAME, self.manifest()), (active, data)])
                                       for name, data in (('ordinary-target', encode(row)),
                                           ('partial-targets', encode(truncated)), ('multiple-receipts', encode(row) * 2))]
        for path, pid, birth, expected in (
                (ordinary, '70', target['processCreated'], 'matches-retained-target'),
                (ordinary, '70', '42', 'same-pid-other-birth-only'),
                (ordinary, '71', '42', 'not-in-returned-targets'),
                (partial, '70', '42', 'no-match-in-truncated-targets'),
                (partial, '70', target['processCreated'], 'matches-retained-target'),
                (multiple, '70', target['processCreated'], 'not-comparable')):
            with self.subTest(zip=path.name, expected=expected):
                report = check_win5_single(self.package, self.receipt, path, 'off', include_retained_lanes=True,
                                           rtss_local_window=window, rtss_observed_target=(pid, birth))
                view = report['rtssStopLocalWindowV1']['operatorTargetComparisonV1']
                self.assertEqual(view['state'], expected)
                self.assertEqual(view['operatorObservedTarget'], dict(pid=int(pid), processCreated=birth))
                self.assertEqual(view.get('matchedTarget'), target if expected == 'matches-retained-target' else None)
                if expected != 'not-comparable':
                    self.assertEqual(view['location']['line'], 1)
                if expected in ('same-pid-other-birth-only', 'no-match-in-truncated-targets'):
                    self.assertEqual(view['samePidOtherBirths'], [target['processCreated']])
        for invalid in (('4294967296', '1'), ('1', '18446744073709551616'), ('070', '1')):
            with self.assertRaisesRegex(ValueError, 'RTSS observed target'):
                check_win5_single(self.package, self.receipt, ordinary, 'off', include_retained_lanes=True,
                                  rtss_local_window=window, rtss_observed_target=invalid)

        before = ('70', target['processCreated'])
        for path, after, state in ((ordinary, before, 'same-process-identity-reported'),
                                   (ordinary, ('70', '42'), 'same-pid-different-birth-reported'),
                                   (multiple, ('71', '42'), 'different-pid-reported')):
            with self.subTest(state=state):
                report = check_win5_single(self.package, self.receipt, path, 'off', include_retained_lanes=True,
                                           rtss_local_window=window, rtss_observed_target=before,
                                           rtss_observed_after=after)
                view = report['rtssStopLocalWindowV1']
                next_evidence = view['nextEvidenceDecisionV1']
                self.assertEqual(next_evidence['state'], ('review-low-frequency-receipt-selection' if path == multiple else
                    'review-same-instance-conflict-before-any-repeat' if after == before else
                    'review-different-observed-identity-without-assuming-restart'))
                self.assertEqual(next_evidence['highFrequency'], 'keep-off')
                self.assertFalse(next_evidence['processExitProven'] or next_evidence['restartProven'])
                observed = view['operatorBeforeAfterIdentityV1']
                self.assertEqual(observed['state'], state)
                self.assertEqual(observed['after'], dict(pid=int(after[0]), processCreated=after[1]))
                self.assertEqual(view['operatorTargetComparisonV1']['state'],
                                 'not-comparable' if path == multiple else 'matches-retained-target')
                conflict = view.get('operatorExitConsistencyV1')
                if path == ordinary and after == before:
                    self.assertEqual(conflict['state'], 'reported-exit-conflicts-with-same-after-identity')
                    self.assertEqual(conflict['target'], observed['after'])
                    self.assertEqual(conflict['location'], view['selectedRetainedReceipt']['location'])
                else:
                    self.assertIsNone(conflict)

        with self.assertRaisesRegex(ValueError, 'requires --rtss-observed-target'):
            check_win5_single(self.package, self.receipt, ordinary, 'off', include_retained_lanes=True,
                              rtss_local_window=window, rtss_observed_after=before)

    def test_rtss_snapshot_files_keep_ambiguous_and_failed_observations_separate(self):
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        window = parse_device_local_window(start, end)
        target = dict(pid=70, processCreated='134409080606891189', attempted=True, requested=True, exited=True)
        row = dict(schemaVersion=1, pid=37, writerProcessCreation100ns='134409080606891189', time=start,
                   event='rtss-stop-request-result', ok=True, reason='stopped', attempted=1, stopped=1,
                   pending=0, error=0, returnedTargets=1, omittedTargets=0, targets=[target])
        field = self.make_zip('snapshot-export', [(EXPORT_MANIFEST_NAME, self.manifest()),
                              ('native-lifecycle.log', json.dumps(row) + '\n')])
        observed = dict(pid=70, processCreated=target['processCreated'], sessionId=1, identityState='reported')
        before = dict(schemaVersion=1, phase='before', startedLocal='2026-12-07T14:14:59+08:00',
                      finishedLocal=start + '+08:00', state='observed-by-name', targets=[observed])
        after = dict(before, phase='after', startedLocal=end + '+08:00',
                     finishedLocal='2026-12-07T14:15:02+08:00', targets=[dict(observed, processCreated='43')])
        paths = [self.directory / (phase + '.json') for phase in ('before', 'after')]
        for name, left, right, expected in (
                ('unique', before, after, (True, True)),
                ('same-exited-target', before, dict(after, targets=[observed]), (True, True)),
                ('same-exited-target-with-peer', before,
                 dict(after, targets=[dict(observed, pid=71), observed]), (True, True)),
                ('same-exited-target-cross-session', before,
                 dict(after, targets=[dict(observed, sessionId=2), dict(observed, pid=71)]), (True, False)),
                ('multiple-other-targets', before,
                 dict(after, targets=[dict(observed, pid=71), dict(observed, pid=72)]), (True, False)),
                ('duplicate-original-after', before, dict(after, targets=[observed, observed]), (True, False)),
                ('conflicting-original-after', before,
                 dict(after, targets=[observed, dict(observed, processCreated='43')]), (True, False)),
                ('original-birth-unavailable-after', before,
                 dict(after, targets=[dict(observed, processCreated=None, identityState='creation-time-unavailable'),
                                      dict(observed, pid=71)]), (True, False)),
                ('multiple', dict(before, targets=[observed, dict(observed, pid=71)]), after, (False, False)),
                ('failed-after', before, dict(after, state='enumeration-failed', targets=[]), (True, False)),
                ('different-session', before, dict(after, targets=[dict(observed, sessionId=2)]), (True, False)),
                ('invalid-before', dict(before, targets=[dict(observed, sessionId=True)]), after, (False, False)),
                ('invalid-after', before, dict(after, targets='bad-shape'), (False, False)),
                ('inside', before, dict(after, startedLocal=start + '+08:00'), (False, False))):
            with self.subTest(name=name):
                raw = []
                for path, value in zip(paths, (left, right)):
                    raw.append(json.dumps(value).encode())
                    path.write_bytes(raw[-1])
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           rtss_local_window=window, rtss_snapshots=paths)
                review = report['rtssSnapshotEvidenceV1']
                self.assertEqual((review['selectedBefore'], review['selectedAfter']), expected)
                self.assertEqual(review['after']['sha256'], hashlib.sha256(raw[1]).hexdigest())
                if name == 'duplicate-original-after':
                    self.assertEqual(review['afterIdentitySelectionV1'], 'duplicate-before-identity-rows')
                if name == 'original-birth-unavailable-after':
                    self.assertEqual(review['afterIdentitySelectionV1'], 'same-pid-birth-unavailable')
                if name.startswith('invalid-'):
                    phase = name.removeprefix('invalid-')
                    other = 'after' if phase == 'before' else 'before'
                    self.assertEqual(review['warnings'], [f'{phase}-snapshot-input-unusable'])
                    self.assertEqual(review[phase]['state'], 'snapshot-input-unusable')
                    self.assertEqual(review[other]['state'], 'observed-by-name')
                    self.assertEqual(len(review[other]['targets']), 1)
                view = report['rtssStopLocalWindowV1']
                self.assertEqual(view['state'], 'one-retained-candidate')
                self.assertEqual('operatorTargetComparisonV1' in view, expected[0])
                self.assertEqual('operatorBeforeAfterIdentityV1' in view, expected[1])
                if expected[0]:
                    self.assertEqual(view['operatorTargetComparisonV1']['state'], 'matches-retained-target')
                if name.startswith('same-exited-target') and expected[1]:
                    self.assertEqual(review['afterIdentitySelectionV1'], 'same-before-identity-observed')
                    self.assertEqual(view['operatorExitConsistencyV1']['state'],
                                     'reported-exit-conflicts-with-same-after-identity')
                else:
                    self.assertNotIn('operatorExitConsistencyV1', view)

        for path, value in zip(paths, (before, after), strict=True):
            path.write_bytes(json.dumps(value).encode())
        cases = (
            ((start + '+08:00', end + '+08:00'), []),
            ((start + '+09:00', end + '+09:00'), ['snapshot-offset-does-not-match-action-window']),
            ((start + '+08:00', end + '+09:00'), ['action-offset-changed']),
            ((start + '0001+08:00', end + '+08:00'), ['action-wall-bounds-do-not-match-native-window']),
        )
        for action, warnings in cases:
            with self.subTest(action=action):
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           rtss_local_window=window, rtss_snapshots=paths, rtss_action_window=action)
                review = report['rtssSnapshotEvidenceV1']
                self.assertEqual(review['operatorActionWindowWithOffset'], action)
                self.assertEqual(review['warnings'], warnings)
                self.assertEqual((review['selectedBefore'], review['selectedAfter']), (not warnings, not warnings))
                for path, phase in zip(paths, ('before', 'after'), strict=True):
                    self.assertEqual(review[phase]['sha256'], hashlib.sha256(path.read_bytes()).hexdigest())
                view = report['rtssStopLocalWindowV1']
                self.assertEqual(view['state'], 'one-retained-candidate')
                self.assertEqual('operatorTargetComparisonV1' in view, not warnings)
                self.assertEqual('operatorBeforeAfterIdentityV1' in view, not warnings)

        receipt_file = self.directory / 'rtss-snapshots-delivery.json'
        receipt_file.write_text(json.dumps(self.receipt), encoding='utf-8')
        main_args = [*FIELD_CLI,
                     '--package', str(self.package), '--receipt', str(receipt_file),
                     '--win5-single', '--high-off', str(field), '--retained-lane-evidence',
                     '--rtss-local-window', start, end]
        run = self.run_cli([*main_args, '--rtss-snapshots', *map(str, paths),
                              '--rtss-action-window', start + '+09:00', end + '+09:00'],
                             capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(json.loads(run.stdout)['rtssSnapshotEvidenceV1']['warnings'],
                         ['snapshot-offset-does-not-match-action-window'])
        run = self.run_cli([*main_args, '--rtss-action-window', start + '+08:00', end + '+08:00'],
                             capture_output=True, text=True)
        self.assertEqual(run.returncode, 2, run.stderr)
        self.assertIn('--rtss-action-window requires --rtss-snapshots', run.stderr)
        missing = self.directory / 'missing-after.json'
        run = self.run_cli([*FIELD_CLI,
                              '--package', str(self.package), '--receipt', str(receipt_file),
                              '--win5-single', '--high-off', str(field), '--retained-lane-evidence',
                              '--rtss-local-window', start, end, '--rtss-snapshots', str(paths[0]), str(missing)],
                             capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        report = json.loads(run.stdout)
        self.assertEqual(report['rtssSnapshotEvidenceV1']['warnings'], ['after-snapshot-input-unusable'])
        self.assertEqual(report['rtssSnapshotEvidenceV1']['before']['targets'], [observed])
        self.assertFalse(report['rtssSnapshotEvidenceV1']['selectedBefore'])
        view = report['rtssStopLocalWindowV1']
        self.assertEqual(view['state'], 'one-retained-candidate')
        self.assertNotIn('operatorTargetComparisonV1', view)

    def test_zip_inventory_failures_withhold_selection_without_discarding_receipt_rows(self):
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        window = parse_device_local_window(start, end)
        active = 'native-lifecycle.log'
        manifest = self.manifest()
        operation = json.loads(next(line.split('=', 1)[1] for line in manifest.decode('utf-8-sig').splitlines()
                                    if line.startswith('exportOperation=')))
        identity = dict(schemaVersion=1, pid=37, writerProcessCreation100ns='134409080606891189', time=start)
        topology = dict(identity, event='display-topology-request-result', stage='invalid-request',
                        topologyReadbackVerified=False, osSubmitted=False, osResult=None, requestedTopology=None)
        rtss = dict(identity, event='rtss-stop-request-result', ok=False, reason='power-changed',
                    attempted=0, stopped=0, pending=0, error=1223, returnedTargets=0, omittedTargets=0, targets=[])
        rows = ''.join(json.dumps(row) + '\n' for row in (topology, rtss))
        staged = ('log-export-snapshot.json', json.dumps(dict(schemaVersion=1, evidenceScope='actual-staged-files', files=[])))
        discovery = ('log-export-availability.json', json.dumps(dict(schemaVersion=1,
                     evidenceScope='discovery-before-snapshot-not-packed-byte-proof', exportOperation=operation, files=[
                         dict(name=active + '.1', present=False, missingReason='file-status-error'),
                         dict(name='virtual-gamepad-samples.log.1', present=False, missingReason='file-status-error')])))
        cases = (('legacy-absent', [], [], None),
                 ('ambiguous-staged', [staged, staged], ['staged-receipt-ambiguous'], None),
                 ('unreadable-staged', [(staged[0], '{')], ['staged-receipt-unreadable'], None),
                 ('bad-schema-discovery', [(discovery[0], '{}')], ['discovery-receipt-unqualified-schema'], None),
                 ('bound-file-status-error', [discovery], [], 'discovery-file-status-error'))
        for label, sidecars, warnings, coverage in cases:
            with self.subTest(label=label):
                field = self.make_zip(label, [(EXPORT_MANIFEST_NAME, manifest), (active, rows)] + sidecars)
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           topology_local_window=window, rtss_local_window=window, virtual_local_window=window)
                self.assertEqual(report['state'], 'candidate-win5-single-export')
                for key in ('displayTopologyLocalWindowV1', 'rtssStopLocalWindowV1'):
                    view = report[key]
                    self.assertEqual(view['inventoryWarnings'], warnings)
                    self.assertEqual([item['reasons'] for item in view['selectionBlockersV1']
                                      if item['kind'] == 'inventory-receipt-warning'], [warnings] if warnings else [])
                    self.assertEqual(view['qualifiedRetainedRows'], 1)
                    self.assertEqual(view['state'], 'inconclusive-retained-evidence' if warnings or coverage
                                     else 'one-retained-candidate')
                    self.assertEqual(view['selectedRetainedReceipt'] is None, bool(warnings or coverage))
                    rotated = next(m for m in view['selectedMembers'] if m['member'] == active + '.1')
                    self.assertEqual(rotated['coverageWarnings'], [coverage] if coverage else [])
                virtual = report['virtualPeriodicObservationsV1']['off']
                self.assertEqual(virtual['inventoryWarnings'], warnings)
                self.assertEqual(virtual['observationState'], 'inconclusive-retained-evidence' if warnings or coverage
                                 else 'no-bound-rows-observed')

    def test_receipt_windows_locate_uncertain_rows_with_a_separate_limit(self):
        active = 'native-lifecycle.log'
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        window = parse_device_local_window(start, end)
        identity = dict(schemaVersion=1, pid=37, writerProcessCreation100ns='134409080606891189', time=start)
        cases = (
            ('displayTopologyLocalWindowV1', 'topology_local_window',
             dict(identity, event='display-topology-request-result', stage='invalid-request',
                  topologyReadbackVerified=False, osSubmitted=False, osResult=None, requestedTopology=None)),
            ('rtssStopLocalWindowV1', 'rtss_local_window',
             dict(identity, event='rtss-stop-request-result', ok=False, reason='power-changed',
                  attempted=0, stopped=0, pending=0, error=1223, returnedTargets=0, omittedTargets=0, targets=[])),
        )
        for view_key, window_arg, receipt in cases:
            with self.subTest(view_key=view_key):
                clock = dict(receipt, time=start + 'Z')
                unbound = dict(receipt, writerProcessCreation100ns=None)
                stale = dict(receipt, writerProcessCreation100ns='93')
                rows = [(json.dumps(row) + '\r\n').encode() for row in [stale, clock] + [unbound] * 64 + [receipt]]
                field = self.make_zip(view_key, [(EXPORT_MANIFEST_NAME, self.manifest()), (active, b''.join(rows))])
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           **{window_arg: window})
                self.assertEqual(report[view_key]['state'], 'inconclusive-retained-evidence')
                self.assertEqual(report[view_key]['selectionBlockersV1'], [dict(kind='uncertain-receipt-rows',
                    member=active, reasons={'local-time-unqualified': 1, 'unresolved-writer-possible-window': 64})])
                member = next(m for m in report['retainedLaneEvidenceV1']['members'] if m['member'] == active)
                view = member[view_key]
                active_summary = next(m for m in report[view_key]['selectedMembers'] if m['member'] == active)
                self.assertEqual(active_summary['receiptRowsByState'], view['rowsByState'])
                self.assertEqual(len(view['inWindowRows']), 1)
                self.assertEqual(len(view['uncertainWindowRows']), 64)
                self.assertEqual(view['uncertainWindowRowsBeyondLimit'], 1)
                self.assertEqual([r['state'] for r in view['uncertainWindowRows'][:2]],
                                 ['local-time-unqualified', 'unresolved-writer-possible-window'])
                for i, row in enumerate(view['uncertainWindowRows'], 1):
                    e = row['location']
                    self.assertEqual((e['line'], e['byteOffset'], e['rawLineSha256']),
                                     (i + 1, sum(map(len, rows[:i])), hashlib.sha256(rows[i]).hexdigest()))
                    self.assertEqual(verify_line(field, e['archiveSha256'], active, 0, e['line'], e['byteOffset'],
                                                 e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_receipt_windows_do_not_hide_wrong_lane_evidence(self):
        active, detail = 'native-lifecycle.log', 'native-detail.log.previous'
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        window = parse_device_local_window(start, end)
        identity = dict(schemaVersion=1, pid=37, writerProcessCreation100ns='134409080606891189', time=start)
        cases = (
            ('displayTopologyLocalWindowV1', 'topology_local_window',
             dict(identity, event='display-topology-request-result', stage='invalid-request',
                  topologyReadbackVerified=False, osSubmitted=False, osResult=None, requestedTopology=None)),
            ('rtssStopLocalWindowV1', 'rtss_local_window',
             dict(identity, event='rtss-stop-request-result', ok=False, reason='power-changed',
                  attempted=0, stopped=0, pending=0, error=1223, returnedTargets=0, omittedTargets=0, targets=[])),
        )
        for view, arg, row in cases:
            def wire(**changes):
                return (json.dumps(dict(row, **changes)) + '\r\n').encode()

            controls = wire(time=end) + wire(writerProcessCreation100ns='93')
            base = [(EXPORT_MANIFEST_NAME, self.manifest()), (active, wire())]
            disappeared = ('log-export-snapshot.json', json.dumps(dict(schemaVersion=1,
                evidenceScope='actual-staged-files', files=[dict(entry=detail,
                status='rotated-log-disappeared-before-snapshot', originalBytesRetained=False)])))
            for name, entries, reasons, gaps in (
                ('wrong-lane', [(detail, controls + wire())], {'in-window-qualified': 1}, []),
                ('uncertain', [(detail, controls + wire(time='bad') + wire(writerProcessCreation100ns=None))],
                 {'local-time-unqualified': 1, 'unresolved-writer-possible-window': 1}, []),
                ('outside-or-stale', [(detail, controls)], {}, []),
                ('optional-absent', [], {}, []),
                ('unparsed', [(detail, controls + b'{invalid}\n')], {}, ['unparsed-complete-rows']),
                ('unterminated', [(detail, controls + wire().rstrip())], {}, ['unterminated-tail']),
                ('rotation-disappeared', [disappeared], {}, ['snapshot-reported-rotation-disappeared']),
            ):
                with self.subTest(view=view, name=name):
                    field = self.make_zip(f'{view}-{name}', base + entries)
                    report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                               **{arg: window})
                    result = report[view]
                    self.assertEqual(result['qualifiedRetainedRows'], 1)
                    self.assertEqual(result['state'], 'inconclusive-retained-evidence' if reasons or gaps else 'one-retained-candidate')
                    blockers = ([dict(kind='possible-window-receipt-in-detail', member=detail, reasons=reasons)] if reasons else [])
                    if gaps:
                        blockers.append(dict(kind='detail-member-coverage-warning', member=detail, reasons=gaps))
                    self.assertEqual(result['selectionBlockersV1'], blockers)
                    self.assertEqual(result['selectedRetainedReceipt'] is None, bool(reasons or gaps))
                    member = next(m for m in report['retainedLaneEvidenceV1']['members'] if m['member'] == detail)
                    member_view = member.get(view, {})
                    for row_view in member_view.get('inWindowRows', []) + member_view.get('uncertainWindowRows', []):
                        e = row_view['location']
                        self.assertGreater(e['line'], 2)
                        self.assertEqual(verify_line(field, e['archiveSha256'], detail, 0, e['line'], e['byteOffset'],
                                                     e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')

            for label, entries, expected, blocker in (
                ('extra-low', [('native-lifecycle.log.2', wire())], 'multiple-retained-candidates',
                 'multiple-qualified-retained-rows'),
                ('extra-detail', [('native-detail.2.log', wire())], 'inconclusive-retained-evidence',
                 'possible-window-receipt-in-detail'),
                ('extra-stale', [('native-lifecycle.log.2', controls)], 'one-retained-candidate', None),
                ('extra-budget', [(f'native-lifecycle.log.{i}', controls) for i in range(2, 7)],
                 'inconclusive-retained-evidence', 'native-receipt-member-budget-exceeded'),
                ('extra-name-limit', [('native-lifecycle.log.' + '2' * 121, wire())],
                 'inconclusive-retained-evidence', 'native-receipt-member-budget-exceeded'),
            ):
                with self.subTest(view=view, name=label):
                    field = self.make_zip(f'{view}-{label}', base + entries)
                    report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                               **{arg: window})
                    result = report[view]
                    self.assertEqual(result['state'], expected)
                    self.assertEqual([b['kind'] for b in result['selectionBlockersV1']], [blocker] if blocker else [])
                    self.assertEqual(result['selectedRetainedReceipt'] is not None, blocker is None)
                    inventory = report['retainedLaneEvidenceV1']['nativeReceiptMemberCoverageV1']
                    self.assertEqual(inventory['omittedExtraMemberCount'],
                                     int(blocker == 'native-receipt-member-budget-exceeded'))

    def test_receipt_windows_expose_export_copy_gaps_without_losing_candidates(self):
        active, rotated = 'native-lifecycle.log', 'native-lifecycle.log.1'
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        window = parse_device_local_window(start, end)
        identity = dict(schemaVersion=1, pid=37, writerProcessCreation100ns='134409080606891189', time=start)
        topology = dict(identity, event='display-topology-request-result', stage='invalid-request',
                        topologyReadbackVerified=False, osSubmitted=False, osResult=None, requestedTopology=None)
        rtss = dict(identity, event='rtss-stop-request-result', ok=False, reason='power-changed',
                    attempted=0, stopped=0, pending=0, error=1223, returnedTargets=0, omittedTargets=0, targets=[])
        rows = b''.join((json.dumps(row) + '\n').encode() for row in (topology, rtss))
        retired = dict(entry=rotated, originalBytesRetained=False)
        staged = dict(entry=rotated, originalBytesRetained=True, bytes=len(rows) + 1)
        same_size = dict(staged, bytes=3)
        complete = dict(schema=1, scope='original-shared-copy-calls-only', stage='copied',
                        sourceSizeKnown=True, sourceBytesAtOpen=3, successfulReadBytes=3,
                        successfulWriteBytes=3, readCalls=1, writeCalls=1, destinationCreated=True,
                        copyComplete=True, sourceStabilityProven=False, durableWriteProven=False,
                        resourceReturnProven=False)
        boundary = 'nativeLifecycleWriterBoundary'
        captured = 'captured-under-writer-lock'
        active_copy = dict(complete, sourceBytesAtOpen=len(rows), successfulReadBytes=len(rows),
                           successfulWriteBytes=len(rows))
        active_stage = dict(entry=active, originalBytesRetained=True, bytes=len(rows))
        cases = (
            ('rotation-disappeared', [dict(retired, status='rotated-log-disappeared-before-snapshot')],
             [], 'snapshot-reported-rotation-disappeared', rows),
            ('volume-changed', [dict(retired, status='retained-volume-changed-before-snapshot')],
             [], 'snapshot-reported-retained-volume-changed', b''),
            ('packed-absent', [staged], [], 'staged-zip-zip-member-absent', rows),
            ('size-mismatch', [staged], [(rotated, b'{}\n')], 'staged-zip-different-size', rows),
            ('ambiguous-claim', [staged, staged], [], 'snapshot-ambiguous', rows),
            ('contradictory-copy', [dict(same_size, copyObservation=dict(complete, successfulReadBytes=2))],
             [(rotated, b'{}\n')], 'snapshot-copy-contradictory', rows),
            ('incomplete-copy', [dict(same_size, copyObservation=dict(complete, stage='destination-close',
                                                                     copyComplete=False))],
             [(rotated, b'{}\n')], 'snapshot-copy-reported-incomplete', rows),
            ('coherent-copy', [dict(same_size, copyObservation=complete)], [(rotated, b'{}\n')], None, rows),
            ('resident-captured', [dict(active_stage, copyObservation=dict(active_copy, **{boundary: captured}))],
             [], None, rows),
            ('resident-flush-failed', [dict(active_stage, copyObservation=dict(active_copy, **{boundary: 'flush-failed'}))],
             [], 'snapshot-' + boundary + '-flush-failed', rows),
            ('resident-boundary-on-rotated', [dict(same_size, copyObservation=dict(complete, **{boundary: captured}))],
             [(rotated, b'{}\n')], 'snapshot-' + boundary + '-inconsistent', rows),
            ('resident-boundary-on-detail', [dict(same_size, entry='native-detail.log',
                                                 copyObservation=dict(complete, **{boundary: captured}))],
             [('native-detail.log', b'{}\n')], 'snapshot-' + boundary + '-inconsistent', rows),
        )
        for name, staged_rows, packed, warning, active_bytes in cases:
            with self.subTest(name=name):
                receipt = dict(schemaVersion=1, evidenceScope='actual-staged-files', files=staged_rows)
                field = self.make_zip(name, [(EXPORT_MANIFEST_NAME, self.manifest()), (active, active_bytes),
                                            ('log-export-snapshot.json', json.dumps(receipt)), *packed])
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           topology_local_window=window, rtss_local_window=window)
                main = report['retainedLaneEvidenceV1']['members'][0]
                for key in ('displayTopologyLocalWindowV1', 'rtssStopLocalWindowV1'):
                    self.assertEqual(report[key]['state'], 'inconclusive-retained-evidence' if warning else
                                     'one-retained-candidate')
                    self.assertEqual(report[key]['qualifiedRetainedRows'], int(bool(active_bytes)))
                    self.assertEqual(report[key]['selectedRetainedReceipt'] is not None, not bool(warning))
                    carrier = staged_rows[0]['entry']
                    selection = report[key]['detailPlacementMembersV1' if carrier == 'native-detail.log'
                                            else 'selectedMembers']
                    warnings = next(m['coverageWarnings'] for m in selection if m['member'] == carrier)
                    if warning:
                        self.assertIn(warning, warnings)
                        kind = 'detail-member-coverage-warning' if carrier == 'native-detail.log' else 'member-coverage-warning'
                        self.assertIn(dict(kind=kind, member=carrier, reasons=warnings),
                                      report[key]['selectionBlockersV1'])
                    else:
                        self.assertEqual(warnings, [])
                        self.assertEqual(report[key]['selectionBlockersV1'], [])
                    self.assertEqual(len(main[key]['inWindowRows']), int(bool(active_bytes)))

    def test_topology_window_cap_cannot_hide_multiple_candidates(self):
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        row = dict(event='display-topology-request-result', schemaVersion=1, topologyReadbackVerified=False,
                   pid=37, writerProcessCreation100ns='134409080606891189', stage='invalid-request',
                   osSubmitted=False, osResult=None, requestedTopology=None, time=start)
        raw = (json.dumps(row) + '\n').encode('ascii')
        field = self.make_zip('topology-cap', [(EXPORT_MANIFEST_NAME, self.manifest()),
                                               ('native-lifecycle.log', raw * 66)])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                   topology_local_window=parse_device_local_window(start, end))
        self.assertEqual(report['displayTopologyLocalWindowV1']['state'], 'multiple-retained-candidates')
        self.assertEqual(report['displayTopologyLocalWindowV1']['selectionBlockersV1'],
                         [dict(kind='multiple-qualified-retained-rows', rows=66)])
        volume = report['retainedLaneEvidenceV1']['members'][0]['displayTopologyLocalWindowV1']
        self.assertEqual(len(volume['inWindowRows']), 64)
        self.assertEqual(volume['inWindowRowsBeyondLimit'], 2)

    def setUp(self):
        directory = fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='ymcc-field-input-')
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.native = hashlib.sha256(b'fixture executable').hexdigest()
        self.package = self.make_zip('test-package', [('YeManCC\\YeManCC.exe', b'fixture executable')])
        self.receipt = dict(zipSha256=hashlib.sha256(self.package.read_bytes()).hexdigest(), nativeSha256=self.native)

    def make_zip(self, name, entries, *, compression=zipfile.ZIP_STORED):
        path = self.directory / (name + '.zip')
        with zipfile.ZipFile(path, 'w', compression=compression) as archive:
            for member, raw in entries:
                with warnings.catch_warnings():
                    warnings.filterwarnings('ignore', message='Duplicate name: .*', category=UserWarning)
                    archive.writestr(member, raw)
        return path

    def manifest(self, ordinal='1', birth='134409080606891189', detail=OFF_FIELDS, tick='240'):
        operation = dict(schema=1, id='37-' + tick + '-' + ordinal, writerPid=37,
                         writerProcessCreation100ns=birth, ordinal=ordinal, startedTickMs=tick,
                         scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        return b'\xef\xbb\xbf' + ('processId=37\r\nnativeSha256=' + self.native.upper() +
                                  '\r\nexportOperation=' + json.dumps(operation) + '\r\n').encode('ascii') + detail

    def recovery_receipt(self, recovery):
        with zipfile.ZipFile(self.package, 'a') as archive:
            archive.writestr('YeManCC/YeManRecoveryService.exe', recovery)
        return dict(self.receipt, zipSha256=hashlib.sha256(self.package.read_bytes()).hexdigest(),
                    packageMembers={'YeManRecoveryService.exe': {'sha256': hashlib.sha256(recovery).hexdigest()}})

    def test_quick_export_router_binds_both_receipts_and_field_marker(self):
        from sleep_field_retry_audit_test import make_candidate, availability, OPERATION, disk_metadata
        from sleep_field_retry_audit import candidate_native, NATIVE_BUILD_PREFIX
        delivery, inbox = self.directory/'quick', self.directory/'inbox'
        delivery.mkdir()
        inbox.mkdir()
        package = delivery/'YeManCC.zip'
        make_candidate(package)
        c = candidate_native(package)
        common = dict(formalReleaseAccepted=False,deployed=False,gitPublished=False,
                      snapshotSha256='e'*64,buildId=c['exportBuildId'])
        receipt = dict(common,status='MAINLINE_QUICK_TEST_PACKAGE_READY',sha256=c['zipSha256'],
                       packageBytes=c['zipBytes'],sourceTreeSha256=c['sourceTreeSha256'],nativeSha256=c['nativeSha256'])
        final = dict(common,status='MAINLINE_FAST_TEST_EXPORT_COMPLETE',stamp='20261224-112633',
                     package=dict(bytes=c['zipBytes'],sha256=c['zipSha256']),nativeBuildId=c['nativeBuildId'],
                     compiledMarker=NATIVE_BUILD_PREFIX+c['nativeBuildId'])
        (delivery/'EXPORT-RECEIPT.json').write_text(json.dumps(receipt))
        readback = delivery/'FINAL-READBACK.json'
        def route():
            return route_field_returns(inbox,[],quick_exports=[('test',delivery)],check_running_marker=True)
        with self.assertRaises(FileNotFoundError):
            route()
        readback.write_text(json.dumps(dict(final,snapshotSha256='f'*64)))
        with self.assertRaises(ValueError):
            route()
        readback.write_text(json.dumps(final))
        with self.assertRaises(ValueError):
            route_field_returns(inbox,[],quick_exports=[('test',delivery)])
        for name,scope,marker in [('ok',disk_metadata(),final['compiledMarker']),
                                  ('foreign',disk_metadata(),NATIVE_BUILD_PREFIX+'d'*64),
                                  ('legacy','nativeSha256='+c['nativeSha256']+'\n',final['compiledMarker']),
                                  ('conflict',disk_metadata(scope='loaded'),final['compiledMarker']),
                                  ('duplicate',disk_metadata()+'nativeSha256Scope=loaded\n',final['compiledMarker'])]:
            key,doc = availability(compiledMarker=marker)
            manifest = 'processId=20\n'+scope+'exportOperation='+json.dumps(OPERATION)+'\n'
            with zipfile.ZipFile(inbox/(name+'.zip'),'x') as z:
                z.writestr(EXPORT_MANIFEST_NAME,manifest)
                z.writestr(key,json.dumps(doc))
        result = route()
        self.assertEqual(result['deliveries']['test']['quickExportBindingV1']['candidate'],final['stamp'])
        self.assertEqual(result['countsByState']['native-digest-scope-invalid-or-ambiguous'],2)
        hits = {Path(r['paths'][0]).stem:r['quickExportIdentityMatchedV1']
                for r in result['reviewQueueV1'][0]['distinctArchives']}
        self.assertEqual(hits,dict(ok=True,foreign=False,legacy=False))
        from route_log_field_returns import intake_against_exports
        with patch('route_log_field_returns.os.walk',side_effect=AssertionError('unexpected inbox scan')):
            for name,expected in [('ok','both-match'),('foreign','disk-only'),('legacy','running-only'),
                                  ('duplicate','running-only'),('conflict','running-only')]:
                r=intake_against_exports(inbox/(name+'.zip'),quick_exports=[('quick',delivery)])
                self.assertEqual(r['exportComparisonV1']['state'],expected,name)
                self.assertEqual(r['exportComparisonV1']['sameReference'],['quick'] if name=='ok' else [])
                self.assertFalse(r['fieldBehaviorProven'])
            with self.assertRaises(ValueError):
                intake_against_exports(inbox/'ok.zip',quick_exports=[('x',delivery),('x',delivery)])
            pin=c['zipSha256'].upper()
            for name,state in [('ok','both-match'),('legacy','running-only'),('foreign','disk-only')]:
                result=intake_against_exports(inbox/(name+'.zip'),pinned_zips=[('local',package,pin)])
                comp=result['exportComparisonV1']
                self.assertEqual(comp['state'],state)
                self.assertEqual(comp['references']['local']['pinnedZipV1']['exportBuildId'],c['exportBuildId'])
                self.assertEqual('logEvidenceCoverageV1' in comp,name=='ok')
            combined=intake_against_exports(inbox/'ok.zip',quick_exports=[('quick',delivery)],
                                            pinned_zips=[('local',package,pin)])
            self.assertEqual(combined['exportComparisonV1']['sameReference'],['quick','local'])
            from route_log_field_returns import broadcast_summary
            message=broadcast_summary(combined,brief=True)['message']
            self.assertIn('参考包双匹配，ZIP SHA256 '+pin[:12].lower(),message)
            self.assertNotIn('quick',message)
            for invalid in [pin[:12],'0'*64,None]:
                with self.assertRaises(ValueError):
                    intake_against_exports(inbox/'ok.zip',pinned_zips=[('local',package,invalid)])
            with self.assertRaises(ValueError):
                intake_against_exports(inbox/'ok.zip',pinned_zips=[('quick',package,pin)],quick_exports=[('quick',delivery)])
            for label,changes in [('wrong-marker',dict(identity_build_id='e'*64)),
                                  ('bad-index',dict(alter_index=lambda payload:payload.pop()))]:
                bad=self.directory/(label+'.zip')
                make_candidate(bad,**changes)
                with self.assertRaises(ValueError):
                    intake_against_exports(inbox/'ok.zip',pinned_zips=[(label,bad,hashlib.sha256(bad.read_bytes()).hexdigest())])

    def test_sony_export_requires_matching_dual_receipts_and_executing_marker(self):
        from sleep_field_retry_audit_test import make_candidate,availability,OPERATION,disk_metadata
        from sleep_field_retry_audit import candidate_native,NATIVE_BUILD_PREFIX
        delivery,inbox=self.directory/'sony',self.directory/'sony-inbox'
        delivery.mkdir();inbox.mkdir()
        package=delivery/'YeManCC.zip'
        make_candidate(package)
        c=candidate_native(package)
        with zipfile.ZipFile(package) as z:
            count=len(z.infolist())
        common=dict(buildId=c['exportBuildId'],version='0.0.54',nativeSha256=c['nativeSha256'],sha256=c['zipSha256'])
        receipt=dict(common,status='MAINLINE_QUICK_TEST_PACKAGE_READY',snapshotSha256='e'*64,zipEntries=count,
                     sourceTreeSha256=c['sourceTreeSha256'],packageBytes=c['zipBytes'],
                     formalReleaseAccepted=False,gitPublished=False,deployed=False)
        final=dict(common,snapshotDigest='e'*64,crcPass=count,formalRelease=False,
                   nativeBuildMarker=NATIVE_BUILD_PREFIX+c['nativeBuildId'])
        (delivery/'EXPORT-RECEIPT.json').write_text(json.dumps(receipt))
        def route(**changes):
            (delivery/'SONY-VERIFIED.json').write_text(json.dumps(dict(final,**changes)))
            return route_field_returns(inbox,[],sony_exports=[('test',delivery)],check_running_marker=True)
        for change in (dict(snapshotDigest='d'*64),dict(crcPass=True),dict(crcPass=count+1),
                       dict(nativeBuildMarker=NATIVE_BUILD_PREFIX+'d'*64),dict(nativeSha256='d'*64),
                       dict(formalRelease=True),dict(buildId='d'*64)):
            with self.assertRaises(ValueError):
                route(**change)
        for label,marker in [('hit',final['nativeBuildMarker']),('other',NATIVE_BUILD_PREFIX+'d'*64)]:
            key,doc=availability(compiledMarker=marker)
            with zipfile.ZipFile(inbox/(label+'.zip'),'x') as z:
                z.writestr(EXPORT_MANIFEST_NAME,'processId=20\n'+disk_metadata()+'exportOperation='+json.dumps(OPERATION)+'\n')
                z.writestr(key,json.dumps(doc))
                z.writestr('virtual-gamepad-frames.log.1',b'not read')
                z.writestr('native-lifecycle.log',b'\xffnot read')
                z.writestr('native-lifecycle.log.1',b'')
                z.writestr('native-lifecycle.previous.log',b'not read')
                z.writestr('native-detail.log',b'not read')
                z.writestr('NATIVE-DETAIL.LOG',b'not read')
                z.writestr('NATIVE-DETAIL.LOG.1',b'not read')
                z.writestr('nested/native-lifecycle.log',b'not read')
        result=route()
        self.assertEqual(result['deliveries']['test']['sonyExportBindingV1']['verifiedMembers'],count)
        from route_log_field_returns import intake_against_exports
        for label,expected in [('hit','both-match'),('other','disk-only')]:
            r=intake_against_exports(inbox/(label+'.zip'),sony_exports=[('sony',delivery)])
            self.assertEqual(r['exportComparisonV1']['state'],expected)
            self.assertEqual(r['exportComparisonV1']['references']['sony']['nativeSha256'],c['nativeSha256'])
            self.assertEqual(r['nativeDiskScopeV1'],'export-time-disk')
            self.assertNotIn('not read',json.dumps(r))
            command=[sys.executable,'-B',str(Path(__file__).with_name('route_log_field_returns.py')),
                '--intake',str(inbox/(label+'.zip')),'--sony-export','sony',str(delivery),'--check-running-marker']
            child=subprocess.run(command,capture_output=True)
            self.assertEqual(child.returncode,0 if label=='hit' else 1,child.stderr)
            self.assertEqual(json.loads(child.stdout),r)
        scan=route_field_returns(inbox,[],sony_exports=[('test',delivery)],check_running_marker=True,scan_running_only=True)
        self.assertIs(scan['deliveries']['test']['motionPackageStringsV1']['present']['neptuneSlotsDroppedV1'],False)
        probes=scan['deliveries']['test']['logEvidenceStringsV1']['present']
        self.assertEqual(set(probes),{'missingSelectionV1','deckTextV1','rendererGatePowerV1','deckZeroAxesV1','rendererGateRecoveryV1','neptuneNoSampleReadV1','rendererFanGateV1','domainGateSaveV1','neptuneReadOmissionV1','rendererGateStagesV1','domainGateRequestsV1','virtualGateTicksV1','logMaintenanceV1','writerSizeClockV1',
                                      'virtualEventOpenV1','gyroStatusAdmissionV1','rotationAtOpenV1','rotationCallsAtOpenV1','modeTransportWindowV1','hintCountsV1',
                                  'loaderExitKnownV1','loaderStopExitQueryErrorV1','loaderStopHadJobV1','loaderStopJobObservationV1','loaderRetentionV1','manualOpen','readReusedHealthy','motionAdmissionRouteV1','selectorObservationV1','motionRuntimeEnabledV1','controllerEdgeV1','physicalMaskV1','neptuneSelectionV1','neptunePairGateV1','neptuneSourceReadV1','neptuneProcessorPathV1','gyroHostBindingV1','motionTriggerGateV1','outputNeutralPlanV1','busTicksV1','notReadyAxesV1','readAttemptSequenceV1','controllerReadAttemptV1','oemCancelGateV1','windowsAgeGateV1','winrtProbeV1','queuedHintV1','resumeGateV1','desktopIsolationSequenceV1'})
        self.assertFalse(any(probes.values()))
        self.assertNotIn('logEvidenceStringsV1',result['deliveries']['test'])
        strings=scan['deliveries']['test']['updatePackageStringsV1']['present']
        self.assertFalse(any(strings.values()))
        self.assertIn('update-archive',strings)
        self.assertNotIn('updatePackageStringsV1',result['deliveries']['test'])
        for entry in scan['reviewQueueV1'][0]['distinctArchives']:
            self.assertEqual(entry['updateIntakeV1']['members'],{
                'resident':{'active':{'listed':1},'rotation':{'empty':1,'listed':1}},
                'detail':{'active':{'ambiguous':2},'rotation':{'noncanonical':1}}})
            self.assertEqual(entry['virtualFrameIntakeV1']['members']['rotated'],'listed')
            self.assertFalse(entry['virtualFrameIntakeV1']['deliveryProven'])
            if entry['sonyExportIdentityMatchedV1']:
                self.assertEqual(entry['queueFieldCoverageV1']['state'],'snapshot-unverified')
                fields=entry['logEvidenceCoverageV1']['fields']
                self.assertEqual(fields['gyroStatusAdmissionV1'],dict(packageString=False,archiveState='row-not-inspected'))
                self.assertEqual(fields['writerSizeClockV1']['archiveState'],'unverified')
            else:
                self.assertNotIn('queueFieldCoverageV1',entry)
                self.assertNotIn('logEvidenceCoverageV1',entry)
        self.assertEqual({Path(r['paths'][0]).stem:r['sonyExportIdentityMatchedV1']
            for r in result['reviewQueueV1'][0]['distinctArchives']},{'hit':True,'other':False})
        with self.assertRaises(ValueError):
            route_field_returns(inbox,[],sony_exports=[('test',delivery)])

    def test_inbox_router_identifies_wrapper_hints_without_accepting_nested_identity(self):
        from route_log_field_returns import classify_manifest
        from check_log_field_inputs import RUNNING_NATIVE_AVAILABILITY
        manifest = self.manifest()
        entries = [('nested/' + EXPORT_MANIFEST_NAME, manifest)] * 9 + [
            (EXPORT_MANIFEST_NAME.upper(), manifest), ('nested\\' + EXPORT_MANIFEST_NAME, manifest),
            (RUNNING_NATIVE_AVAILABILITY, 'not authoritative without manifest')]
        field = self.make_zip('wrapped-identity', entries)
        routed = classify_manifest(field, marker_targets={})
        self.assertEqual(routed['state'], 'manifest-missing')
        self.assertNotIn('reportedNativeSha256', routed)
        self.assertNotIn('runtimeOnlyCandidateV1', routed)
        self.assertNotIn('runningMarkerScanV1', routed)
        hint = routed['missingManifestPlacementV1']
        self.assertEqual(hint['countsByKind'], {'nested-manifest-name':10, 'noncanonical-root-manifest-name':1,
                                              'root-availability-without-manifest':1})
        self.assertEqual(hint['examplesOmitted'], 4)
        self.assertEqual(len(hint['examples']), 8)

    def test_inbox_router_does_not_treat_unknown_or_reported_target_as_admitted(self):
        delivery, inbox = (self.directory / name for name in ('delivery', 'inbox'))
        delivery.mkdir()
        inbox.mkdir()
        (delivery / 'YeManCC.zip').write_bytes(self.package.read_bytes())
        (delivery / 'DELIVERY-VERIFIED.json').write_text(json.dumps(self.receipt), encoding='utf-8')
        manifest = self.manifest()
        report_targets = [('task-1', delivery), ('task-2', delivery)]
        for name, entries in (
                ('match', [(EXPORT_MANIFEST_NAME, manifest)]),
                ('no-writer', [(EXPORT_MANIFEST_NAME, b'nativeSha256=' + self.native.encode() + b'\n')]),
                ('other', [(EXPORT_MANIFEST_NAME, manifest.replace(self.native.upper().encode(), b'A' * 64))]),
                ('nested-only', [('nested/' + EXPORT_MANIFEST_NAME, manifest)]),
                ('ambiguous', [(EXPORT_MANIFEST_NAME, manifest), (EXPORT_MANIFEST_NAME, manifest)]),
                ('bad-digest', [(EXPORT_MANIFEST_NAME, b'nativeSha256=bogus\n')])):
            fixture = self.make_zip(name, entries)
            fixture.rename(inbox / fixture.name)
        (inbox / 'broken.ZIP').write_bytes(b'not a ZIP')
        copies = inbox / 'forwarded'
        copies.mkdir()
        (copies / 'same-bytes.zip').write_bytes((inbox / 'match.zip').read_bytes())
        result = route_field_returns(inbox, report_targets)
        by_name = {Path(row['path']).stem: row for row in result['archives']}
        self.assertEqual(result['countsByState'], {'target-reported': 3, 'other-reported-native': 1,
            'manifest-missing': 1, 'manifest-ambiguous': 1, 'native-digest-invalid-or-ambiguous': 1, 'unreadable': 1})
        self.assertEqual(by_name['match']['matchingDeliveries'], ['task-1', 'task-2'])
        self.assertEqual(by_name['match']['fieldIdentity']['state'], 'matching-export-time-disk-exe')
        self.assertEqual(by_name['no-writer']['fieldIdentity']['state'], 'matching-digest-writer-unqualified')
        self.assertNotIn('fieldIdentity', by_name['nested-only'])
        self.assertNotIn('fieldIdentity', by_name['other'])
        self.assertEqual(result['traversalErrors'], [])
        queue = result['reviewQueueV1']
        self.assertEqual([item['delivery'] for item in queue], ['task-1', 'task-2'])
        for item in queue:
            self.assertEqual(len(item['distinctArchives']), 2)
            match, no_writer = item['distinctArchives']
            self.assertEqual(match['zipSha256'], by_name['match']['fieldIdentity']['zipSha256'])
            self.assertEqual(match['exportDetailReading'], 'off')
            self.assertEqual(match['paths'], [str(inbox / 'match.zip'), str(copies / 'same-bytes.zip')])
            self.assertEqual(no_writer['identityState'], 'matching-digest-writer-unqualified')
            self.assertEqual(no_writer['paths'], [str(inbox / 'no-writer.zip')])

    def test_router_single_intake_queue_fields_bound_to_same_reference(self):
        from route_log_field_returns import intake_against_exports,_QUEUE_FIELDS,_LOG_EVIDENCE_LITERALS
        from sleep_field_retry_audit_test import availability,OPERATION,disk_metadata
        from sleep_field_retry_audit import NATIVE_BUILD_PREFIX
        field='gyroLastGateOffOrdinalV1'
        probes=dict.fromkeys(_QUEUE_FIELDS,True)
        probes['sensorDetailEnabledV1']=False
        refs={'a':dict(expectedNativeSha256='a'*64,expectedCompiledMarker=NATIVE_BUILD_PREFIX+'a'*64,
            packageSha256='c'*64,motionPackageStringsV1=dict(present=probes),
            logEvidenceStringsV1=dict(present={k.removesuffix('='):True for k in _LOG_EVIDENCE_LITERALS}))}
        def read(tag,marker='a',**changes):
            key,doc=availability(compiledMarker=NATIVE_BUILD_PREFIX+marker*64)
            doc.update(self._router_queue_doc(OPERATION))
            q=doc['inputCaptureQueueEvidence']
            q.update(writerPid=20,sensorDetailEnabledV1=False)
            q.update(changes)
            manifest='processId=20\n'+disk_metadata('a'*64)+'exportOperation='+json.dumps(OPERATION)+'\n'
            z=self.make_zip('queue-reference-'+tag,[(EXPORT_MANIFEST_NAME,manifest),(key,json.dumps(doc))])
            with patch('route_log_field_returns._verified_deliveries',return_value=(refs,{},{})):
                return intake_against_exports(z,quick_exports=[('a',self.directory)])['exportComparisonV1']
        zero=read('zero',gyroLastGateOffOrdinalV1=0)['queueFieldCoverageV1']['a']
        self.assertIn(field,zero['reported'])
        self.assertEqual(zero['snapshotOnly'],['sensorDetailEnabledV1'])
        self.assertIn(field,read('legacy')['queueFieldCoverageV1']['a']['packageStringOnly'])
        for tag,kw in [('foreign',dict(writerPid=21)),('invalid',dict(gyroLastGateOffOrdinalV1=2))]:
            self.assertEqual(read(tag,**kw)['queueFieldCoverageV1']['a'],dict(state='snapshot-unverified'))
        self.assertNotIn('queueFieldCoverageV1',read('other','b'))

    def test_router_single_intake_cross_build_and_missing_identity_are_not_matches(self):
        from route_log_field_returns import intake_against_exports,broadcast_summary
        from sleep_field_retry_audit_test import availability, OPERATION, disk_metadata
        from sleep_field_retry_audit import NATIVE_BUILD_PREFIX
        refs={k:dict(expectedNativeSha256=k*64,expectedCompiledMarker=NATIVE_BUILD_PREFIX+k*64,
                     packageSha256=k*64,logEvidenceStringsV1=dict(present={})) for k in ('a','b')}
        def check(tag,marker,disk,*,inventory=None,**extra):
            key,doc=availability(compiledMarker=NATIVE_BUILD_PREFIX+marker*64,**extra)
            if inventory is not None:
                doc.update(schemaVersion=1,files=[],evidenceScope='discovery-before-snapshot-not-packed-byte-proof',**inventory)
            manifest='processId=20\nappVersion=0.0.54\n'+disk+'exportOperation='+json.dumps(OPERATION)+'\n'
            z=self.make_zip('cross-'+tag,[(EXPORT_MANIFEST_NAME,manifest),(key,json.dumps(doc))])
            with patch('route_log_field_returns._verified_deliveries',return_value=(refs,{},{})):
                return intake_against_exports(z,sony_exports=[('a',self.directory),('b',self.directory)])
        fields=('missingSelectionV1','deckTextV1','rendererGatePowerV1','deckZeroAxesV1','rendererGateRecoveryV1','neptuneNoSampleReadV1','rendererFanGateV1','domainGateSaveV1','neptuneReadOmissionV1','rendererGateStagesV1','domainGateRequestsV1','virtualGateTicksV1','logMaintenanceV1','writerSizeClockV1','virtualEventOpenV1','gyroStatusAdmissionV1','rotationAtOpenV1','rotationCallsAtOpenV1','modeTransportWindowV1','hintCountsV1',
                                  'loaderExitKnownV1','loaderStopExitQueryErrorV1','loaderStopHadJobV1','loaderStopJobObservationV1','loaderRetentionV1','manualOpen','readReusedHealthy','motionAdmissionRouteV1','selectorObservationV1','motionRuntimeEnabledV1','controllerEdgeV1','physicalMaskV1','neptuneSelectionV1','neptunePairGateV1','neptuneSourceReadV1','neptuneProcessorPathV1','gyroHostBindingV1','motionTriggerGateV1','outputNeutralPlanV1','busTicksV1','notReadyAxesV1','readAttemptSequenceV1','controllerReadAttemptV1','oemCancelGateV1','windowsAgeGateV1','winrtProbeV1','queuedHintV1','resumeGateV1','desktopIsolationSequenceV1')
        refs['a']['logEvidenceStringsV1']['present']=dict.fromkeys(fields,True)
        matched=check('joint','a',disk_metadata('a'*64))['exportComparisonV1']
        coverage=matched['logEvidenceCoverageV1']
        self.assertEqual(list(coverage),['a'])
        self.assertEqual(set(coverage['a']['fields']),set(fields))
        self.assertEqual(coverage['a']['fields']['gyroStatusAdmissionV1']['archiveState'],'row-not-inspected')
        self.assertEqual(coverage['a']['fields']['domainGateRequestsV1'],dict(packageString=True,archiveState='unverified'))
        cell=dict(missingProof=0,admissionRejected=1,exiting=0,retired=0,applied=1)
        requests=dict(scope='process-domain-set-requests-nonatomic-not-clicks-or-persistence',enable=cell,disable=cell)
        for expected,inv in [('not-reported',{}),('invalid',dict(domainGateRequestsV1={})),
                             ('reported',dict(domainGateRequestsV1=requests))]:
            got=check('requests-'+expected,'a',disk_metadata('a'*64),inventory=inv)['exportComparisonV1']
            self.assertEqual(got['logEvidenceCoverageV1']['a']['fields']['domainGateRequestsV1'],
                             dict(packageString=True,archiveState=expected))
        split=check('split','a',disk_metadata('b'*64))['exportComparisonV1']
        self.assertNotIn('logEvidenceCoverageV1',split)
        self.assertEqual((split['state'],split['diskMatches'],split['runningMatches'],split['sameReference']),
                         ('different-references',['b'],['a'],[]))
        self.assertEqual(check('neither','c',disk_metadata('d'*64))['exportComparisonV1']['state'],'neither-matches')
        incomplete=check('unknown','a','',writerPid=21)['exportComparisonV1']
        self.assertEqual(incomplete['state'],'identity-incomplete')
        self.assertFalse(incomplete['qualifiedRunningClaim'] or incomplete['qualifiedDiskClaim'])
        for i,(marker,disk,expected) in enumerate([('a','b','分别匹配不同参考包'),('a','d','仅运行标记'),
                                                  ('c','a','仅磁盘'),('c','d','均未匹配')]):
            draft=broadcast_summary(check('draft-'+str(i),marker,disk_metadata(disk*64)),brief=True)
            self.assertIn(expected,draft['message'])
            self.assertNotIn('双匹配',draft['message'])
        refs['b']['packageSha256']='a'*12+'b'*52
        refs['private-path\nprivate-note']=dict(refs['a'])
        draft=broadcast_summary(check('alias','a',disk_metadata('a'*64)),brief=True)
        self.assertIn('ZIP SHA256 '+'a'*16,draft['message'])
        self.assertNotIn('private',draft['message'])
        refs['private-path\nprivate-note']['packageSha256']='f'*64
        multi=check('multi','a',disk_metadata('a'*64))
        for brief in (False,True):
            message=broadcast_summary(multi,brief=brief)['message']
            self.assertIn('双匹配 2 个不同参考 ZIP',message)
            self.assertNotIn('private',message)
        self.assertEqual(broadcast_summary(multi,announced=[multi['zipSha256']],brief=True)['state'],'withheld-duplicate')
        foreign=check('unbound','a',disk_metadata('a'*64),operation=dict(OPERATION,writerProcessCreation100ns='93'))
        self.assertNotIn('exportComparisonV1',foreign)

    def test_router_media_snapshot_receipt_is_not_a_download_result(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='game-media-downloads.json'
        copied=dict(name=name,present=True,copied=True,copiedBytes=1)
        failed=dict(name=name,present=True,copied=False,missingReason='media-state-copy-failed',win32Error=32)
        def read(tag,files,names=(name,),other=False,**changes):
            media=dict(schemaVersion=1,evidenceScope='per-file-snapshots-of-existing-shared-media-state',
                       sourceReadOnly=True,networkStarted=False,workerStarted=False,coherentAcrossFiles=False,
                       maxBytesPerFile=16777216,rootObserved=True,files=files,dataRoot='private')
            media.update(changes)
            availability=dict(exportOperation=dict(op,writerPid=99) if other else op,sharedGameMedia=media)
            path=self.make_zip('media-copy-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(availability)),*((n,b'x') for n in names)])
            report=intake_receipt(path)
            self.assertNotIn('private',json.dumps(report))
            return report.get('mediaSnapshotCopiesV1')
        self.assertIsNone(read('other',[copied],other=True))
        self.assertEqual(read('schema',[copied],schemaVersion=True),{'state':'unqualified'})
        for tag,files,names,state in [
                ('ok',[copied],[name],'size-matched'),('missing',[copied],[],'missing-member'),
                ('unknown',[],[name],'not-reported'),('short',[dict(copied,copiedBytes=2)],[name],'size-conflict'),
                ('bool',[dict(copied,copiedBytes=True)],[name],'unqualified'),
                ('alias',[copied],[name,name.upper()],'ambiguous-member'),
                ('dup',[copied,dict(copied,name=name.upper())],[name],'ambiguous-receipt'),
                ('stray',[failed],[name],'unexpected-member'),
                ('error',[failed],[],'not-copied'),
                ('bad',[dict(failed,missingReason='private')],[],'unqualified')]:
            item=read(tag,files,names)['files'][name]
            self.assertEqual(item['state'],state,tag)
            if tag=='error':
                self.assertEqual(item['win32Error'],32)
                self.assertEqual(item['reason'],'media-state-copy-failed')

    def test_router_single_intake_pins_crc_identity_and_excludes_free_text(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()+b'\nappVersion=0.0.54.0\ncomment=private\n'
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        def make(tag,operation=op,source=manifest,extra=()):
            path=self.directory/('single-'+tag+'.zip')
            with zipfile.ZipFile(path,'x',compression=zipfile.ZIP_STORED) as z:
                z.writestr(EXPORT_MANIFEST_NAME,source)
                z.writestr('log-export-availability.json',json.dumps(dict(exportOperation=operation,notes='private')))
                z.writestr('input-capture.jsonl',b'private-data')
                for name,data in extra:
                    z.writestr(name,data)
            return path
        good=make('good')
        cache=make('cache',extra=[('game-target.json',b'private'),('trainers.json',b'private'),
            ('TRAINERS.JSON',b'private'),('last-game-status.json',b''),('game-media-downloads.json',b'private-list'),
            ('game-media-download-progress.json',b'private-progress'),('nested/library-scan.json',b'private'),
            ('game-media.json.1',b'private')])
        inventory=intake_receipt(cache)['evidenceFilesV1']
        snapshots=inventory['byRole']['snapshot']
        self.assertEqual(set(snapshots['active']),{'game-target.json','game-media-downloads.json',
                                                  'game-media-download-progress.json'})
        self.assertEqual(snapshots['empty'],['last-game-status.json'])
        self.assertEqual(snapshots['ambiguous'],['trainers.json'])
        self.assertNotIn('trainers.json',inventory['physicalByMemberV1'])
        self.assertNotIn('private',json.dumps(inventory))
        self.assertEqual(inventory['physicalByMemberV1']['game-media-downloads.json']['sha256'],
                         hashlib.sha256(b'private-list').hexdigest())
        result=intake_receipt(good)
        self.assertEqual(result['state'],'operation-matched')
        self.assertEqual(result['zipSha256'],hashlib.sha256(good.read_bytes()).hexdigest())
        self.assertEqual(result['reportedVersion'],'0.0.54.0')
        self.assertEqual(result['crc'],dict(state='checked',members=3))
        self.assertNotIn('private',json.dumps(result))
        mixed=make('roles',extra=[('sleep-facts.log.previous',b'private'),('sleep-facts.log',b''),
            ('input-capture.jsonl.prev',b'private'),('INPUT-CAPTURE.JSONL.PREV',b'private'),
            ('gyro-motion-samples.log',b'not parsed'),('virtual-gamepad.log.1',b'not parsed'),
            ('virtual-gamepad-frames.log.1',b'not parsed'),('controller-motion-evidence.json',b'{}'),
            ('nested/native-detail.log',b'private'),('private-name.log',b'private')])
        roles=intake_receipt(mixed)['evidenceFilesV1']
        self.assertEqual(roles['byRole'],dict(
            resident=dict(empty=['sleep-facts.log'],rotation=['sleep-facts.log.previous']),
            detail=dict(active=['input-capture.jsonl'],ambiguous=['input-capture.jsonl.prev']),
            periodic=dict(active=['gyro-motion-samples.log'],rotation=['virtual-gamepad-frames.log.1']),
            eventsOrLegacyMixed=dict(rotation=['virtual-gamepad.log.1']),
            snapshot=dict(active=['controller-motion-evidence.json'])))
        self.assertNotIn('private',json.dumps(roles))
        from route_log_field_returns import broadcast_summary
        draft=broadcast_summary(intake_receipt(mixed))
        self.assertEqual(draft['state'],'draft')
        self.assertFalse(draft['sent'])
        self.assertNotIn('private',draft['message'])
        self.assertIn('virtual-gamepad-frames.log.1',draft['message'])
        self.assertIn('重名或非规范：input-capture.jsonl.prev',draft['message'])
        self.assertIn('周期1',draft['message'])
        brief=broadcast_summary(intake_receipt(mixed),brief=True)
        self.assertEqual(brief['state'],'draft')
        self.assertFalse(brief['sent'])
        self.assertIn(brief['zipSha256'],brief['message'])
        self.assertIn('0.0.54.0',brief['message'])
        self.assertIn('CRC',brief['message'])
        self.assertIn('不执行',brief['message'])
        self.assertLess(len(brief['message']),250)
        for text in ('private','分卷：','input-capture','所选非空主文件','导出开关'):
            self.assertNotIn(text,brief['message'])
        cmd=[sys.executable,'-B',str(Path(__file__).with_name('route_log_field_returns.py')),
             '--intake',str(mixed),'--broadcast-brief']
        child=self.run_cli(cmd,capture_output=True)
        self.assertEqual(child.returncode,0,child.stderr)
        self.assertEqual(json.loads(child.stdout),brief)
        from route_log_field_returns import _read_intake
        with patch('route_log_field_returns._intake_roles',side_effect=AssertionError), \
             patch('route_log_field_returns._open_receipt',side_effect=AssertionError), \
             patch('route_log_field_returns._intake_writer_windows',side_effect=AssertionError):
            identity=_read_intake(mixed,None,brief_only=True)
        self.assertNotIn('evidenceFilesV1',identity)
        self.assertEqual(broadcast_summary(identity,brief=True),brief)
        repeated=self.run_cli(cmd+['--announced-sha256',brief['zipSha256'].upper()],capture_output=True)
        self.assertEqual(repeated.returncode,1)
        self.assertEqual(json.loads(repeated.stdout)['state'],'withheld-duplicate')
        self.assertNotIn('message',json.loads(repeated.stdout))
        self.assertEqual(broadcast_summary(result,brief=True,records=[self.directory])['state'],'withheld-review')
        bad=make('corrupt')
        bad.write_bytes(bad.read_bytes().replace(b'private-data',b'changed-data'))
        self.assertEqual(intake_receipt(bad)['crc'],dict(state='member-unreadable',memberIndex=2))
        blocked=broadcast_summary(intake_receipt(bad))
        self.assertEqual(blocked,broadcast_summary(intake_receipt(bad),brief=True))
        self.assertEqual(blocked['state'],'withheld-unverified')
        self.assertNotIn('message',blocked)
        self.assertEqual(broadcast_summary(_read_intake(bad,None,brief_only=True),brief=True),blocked)
        foreign=intake_receipt(make('foreign',dict(op,writerProcessCreation100ns='123')))
        self.assertEqual(foreign['state'],'operation-unverified')
        self.assertNotIn('exportOperationId',foreign)
        self.assertNotIn('reportedVersion',intake_receipt(make('text',source=manifest+b'appVersion=private\n')))
        self.assertEqual(intake_receipt(make('alias',extra=[(EXPORT_MANIFEST_NAME.upper(),manifest)]))['state'],
                         'manifest-ambiguous')
        with patch('ai_log_reader.MAX_TOTAL',1):
            self.assertEqual(intake_receipt(good)['crc']['state'],'byte-or-member-limit')
        with patch('route_log_field_returns._intake_crc') as crc:
            def replace(*args):
                good.write_bytes(good.read_bytes()+b'x')
                return dict(state='checked',members=3)
            crc.side_effect=replace
            self.assertEqual(intake_receipt(good),dict(state='archive-changed-during-route'))

    def test_router_menu_field_coverage_requires_matching_build_and_source(self):
        from route_log_field_returns import intake_against_exports,_LOG_EVIDENCE_LITERALS
        from sleep_field_retry_audit_test import availability,OPERATION,disk_metadata
        from sleep_field_retry_audit import NATIVE_BUILD_PREFIX
        strings={k.removesuffix('='):True for k in _LOG_EVIDENCE_LITERALS}
        refs={'ref':dict(expectedNativeSha256='a'*64,expectedCompiledMarker=NATIVE_BUILD_PREFIX+'a'*64,
            packageSha256='b'*64,logEvidenceStringsV1=dict(present=strings))}
        def line(**kw):
            row=dict(event='connection-check',diagnosticSchema=2,processPid=20,
                     writerProcessCreation100ns=OPERATION['writerProcessCreation100ns'],
                     scope='steam-menu-completion',source='ymcc-steam-button',attempted=True,
                     connectionRequested=False,readSlotWaitMs=0,readInFlight=False,readCoalesced=False)
            return json.dumps(dict(row,**kw)).encode()+b'\n'
        def check(tag,data,inspect=True,marker='a'):
            k,doc=availability(compiledMarker=NATIVE_BUILD_PREFIX+marker*64)
            manifest='processId=20\n'+disk_metadata('a'*64)+'exportOperation='+json.dumps(OPERATION)+'\n'
            path=self.make_zip('menu-fields-'+tag,[(EXPORT_MANIFEST_NAME,manifest),(k,json.dumps(doc)),
                ('decky-sidebar.log',data)])
            with patch('route_log_field_returns._verified_deliveries',return_value=(refs,{},{})):
                result=intake_against_exports(path,quick_exports=[('ref',self.directory)],menu_evidence=inspect)
            return result['exportComparisonV1'].get('logEvidenceCoverageV1',{}).get('ref',{})
        reuse=line(manualOpen=False,readReusedHealthy=True)
        self.assertFalse(check('mismatch',reuse,marker='b'))
        self.assertEqual(check('plain',reuse,False)['fields']['manualOpen']['archiveState'],'row-not-inspected')
        for tag,data,manual,healthy in [
                ('reuse',reuse,'reported','reported'),('legacy',line(),'absent','unreported'),
                ('open',line(manualOpen=True),'reported','unreported'),
                ('foreign',line(processPid=38),'no-writer-completion','no-writer-completion'),
                ('probe',line(scope='qam-open',source='probe-result'),'no-writer-completion','no-writer-completion'),
                ('unknown',line(source='unknown-menu-source'),'unqualified','unqualified'),
                ('conflict',line(manualOpen=True,readReusedHealthy=True),'conflict','conflict'),
                ('mixed',reuse+line(source='ymcc-quick-access'),'mixed','reported'),
                ('tail',reuse+b'{','partial','partial')]:
            view=check(tag,data)
            self.assertEqual(view['fields']['manualOpen'],dict(packageString=True,archiveState=manual),tag)
            self.assertEqual(view['fields']['readReusedHealthy']['archiveState'],healthy,tag)
            if tag=='mixed':
                by_source=view['menuFieldsBySourceV1']
                self.assertEqual(by_source['ymcc-steam-button']['manualOpen'],'reported')
                self.assertEqual(by_source['ymcc-quick-access']['readReusedHealthy'],'unreported')

    def test_router_capture_virtual_session_is_independent(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='virtual-adaptation-session.jsonl'
        scope='snapshotTickMs=export-request;capturedTickMs=original-first-sample;Windows-boot-monotonic'
        def read(tag,header=None,receipt=None,tail=b'',slot=1,alias=False):
            begin=dict(schema='ymcc.adaptation-process-export/1',record='process_begin',writerPid=37,
                       writerProcessCreation100ns=op['writerProcessCreation100ns'],snapshotAvailable=True,
                       snapshotTickMs=260,clockScope=scope,exportOperation=op,capacity=512,knownFactsAtSnapshot=1,
                       busyDropsAtSnapshot=0,capacityDropsAtSnapshot=0,durabilityInferred=False,completeHistory=False)
            begin.update(header or {})
            witness=dict(record='first_witness',slotOrdinal=slot,capturedTickMs=245,firstSample={'private':True})
            end=dict(record='process_end',snapshotAvailable=True,knownFactsAtSnapshot=1,writtenFacts=1,
                     omittedFacts=0,omissions=[],retainedSnapshotRowsComplete=True,
                     sourceFirstWitnessCoverageComplete=False,completeHistory=False)
            raw=b''.join(json.dumps(x).encode()+b'\n' for x in (begin,witness,end))+tail
            copy=dict(schemaVersion=1,saved=True,file=name,bytes=len(raw),snapshotAvailable=True,
                      knownFactsAtSnapshot=1,writtenFacts=1,omittedFacts=0,retainedSnapshotRowsComplete=True,
                      sourceFirstWitnessCoverageComplete=False)
            copy.update(receipt or {})
            doc=dict(exportOperation=op,virtualAdaptation=dict(currentProcessExport=copy))
            files=[(EXPORT_MANIFEST_NAME,manifest),('log-export-availability.json',json.dumps(doc)),(name,raw)]
            if alias:
                files.append((name.upper(),raw))
            path=self.make_zip('virtual-scope-'+tag,files)
            view=intake_receipt(path,capture_volume=True)['captureVolumeIntakeV1']
            self.assertEqual(view['retainedWriterStateV1'],'missing-carrier')
            self.assertNotIn('private',json.dumps(view))
            return view['virtualWitnessSessionV1']
        verified=read('valid')
        self.assertEqual(verified['state'],'consistent-complete-retained-snapshot')
        self.assertEqual(verified['byExportStart']['after']['first']['line'],2)
        for request,relation in [(241,'after'),(245,'tied'),(260,'before')]:
            item=read('clock-'+relation,header=dict(snapshotTickMs=request,busyDropsAtSnapshot=3))
            self.assertEqual(item['state'],'consistent-complete-retained-snapshot')
            self.assertEqual(item['bySessionRequest'][relation],item['byExportStart']['after'])
            self.assertEqual(item['offerCountersV1']['busyDropsAtSnapshot'],3)
            self.assertEqual(item['offerCountersV1']['capacityDropsAtSnapshot'],0)
            self.assertEqual(item['offerCountersV1']['reservationCounterState'],'absent')
            self.assertNotIn('sdReservedCapacityDropsV1',item['offerCountersV1'])
        uncertain=read('clock-unknown',header=dict(clockScope='private'))
        self.assertNotIn('byExportStart',uncertain)
        self.assertEqual(uncertain['writtenFacts'],1)
        self.assertEqual(uncertain['clockState'],'unqualified')
        for tag,params in [('pid',dict(header=dict(writerPid=38))),('birth',dict(header=dict(writerProcessCreation100ns='99'))),
                ('op',dict(header=dict(exportOperation=dict(op,ordinal='2')))),('alias',dict(alias=True)),
                ('byte',dict(receipt=dict(bytes=1))),('bool',dict(receipt=dict(writtenFacts=True))),
                ('tail',dict(tail=b'{')),('slot',dict(slot=2)),('time',dict(header=dict(snapshotTickMs=239)))]:
            self.assertNotIn('byExportStart',read(tag,**params),tag)

    def test_router_capture_retained_writer_scope(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='input-capture.jsonl'
        def row(pid,birth=op['writerProcessCreation100ns']):
            return json.dumps(dict(kind='private',writerPid=pid,writerProcessCreation100ns=birth)).encode()+b'\n'
        def make(tag,entries):
            return self.make_zip('retained-writer-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*entries])
        prior=make('prior',[(name,row(37))])
        for tag,entries,state in [
                ('foreign',[(name,row(38)),(name+'.prev',row(37,'99'))],'other-writers-only'),
                ('mixed',[(name,row(37)+row(38)),(name+'.prev',row(37,'99'))],'export-writer-present'),
                ('unknown',[(name,row(38)+row(True))],'writer-unresolved'),
                ('truncated',[(name,row(38)+b'{')],'partial'),
                ('ambiguous',[(name,row(38)),(name.upper(),row(37))],'partial'),
                ('empty',[(name,b'')],'empty-carrier'),('none',[],'missing-carrier')]:
            report=intake_receipt(make(tag,entries),previous=prior,capture_volume=True)
            view=report['captureVolumeIntakeV1']
            self.assertEqual(view['retainedWriterStateV1'],state,tag)
            self.assertEqual('仅见其他进程' in broadcast_summary(report)['message'],tag=='foreign')
            if tag=='mixed':
                cells=view['members'][name]['retainedWritersV1']
                self.assertEqual(cells['matched-prefix']['export-writer']['rows'],1)
                self.assertEqual(cells['outside-prefix']['other-writer']['bytes'],len(row(38)))
                self.assertEqual(cells['outside-prefix']['other-writer']['first']['byteOffset'],len(row(37)))
                self.assertNotIn('private',json.dumps(cells))

    def test_router_capture_resident_edge_keys(self):
        from route_log_field_returns import intake_receipt,_EdgeAttemptIndex
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        lifecycle='native-lifecycle.log'
        capture='input-capture.jsonl'
        def line(**kw):
            return json.dumps(dict(writerProcessCreation100ns=op['writerProcessCreation100ns'],**kw)).encode()+b'\n'
        def resident(seq,wake=True,pid=37):
            return line(pid=pid,event='gamepad-controller-'+('wake' if wake else 'sleep'),controllerReadAttemptV1=seq)
        def detail(seq,wake=True,pid=37):
            return line(writerPid=pid,kind='controller-'+('wake' if wake else 'sleep'),t=77,
                        controllerEdgeV1=dict(readAttemptSequenceV1=seq))
        def make(tag,files):
            return self.make_zip('edge-join-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*files])
        def check(path,previous=None):
            return intake_receipt(path,previous=previous,capture_volume=True)['captureVolumeIntakeV1']['edgeAttemptJoinV1']
        seq=1<<34
        old=make('old',[(lifecycle,resident(seq)),(capture,detail(seq))])
        files=[(lifecycle+'.1',resident(seq)+resident(2)+resident(3)+resident(4)+resident(5,pid=38)),
               (lifecycle,resident(3)+resident(False)+line(pid=37,event='gamepad-controller-wake',connectionEdgeSequence=5)),
               (capture,detail(seq)+detail(2,False)+detail(3)+detail(4,pid=38)+detail(5)+detail(True))]
        current=make('new',files)
        result=check(current,old)
        self.assertEqual(result['state'],'reviewed')
        groups=result['byAttemptState']
        self.assertEqual({k:v['attempts'] for k,v in groups.items()},
                         {'same-key':1,'kind-conflict':1,'ambiguous':1,'resident-only':1,'capture-only':1})
        witness=groups['same-key']['first']
        self.assertEqual(witness['readAttempt'],seq)
        self.assertEqual(witness['resident']['member'],lifecycle+'.1')
        self.assertEqual(witness['capture']['rawLineSha256'],hashlib.sha256(detail(seq)).hexdigest())
        self.assertEqual([witness[k]['region'] for k in ('resident','capture')],['prefix','prefix'])
        self.assertEqual(result['rows']['resident'],dict(keyed=5,invalid=1,unreported=1))
        retained=result['retainedByMemberV1']
        prefix=retained['resident'][lifecycle+'.1']['prefix']
        self.assertEqual((prefix['rows'],prefix['bytes']),(1,len(resident(seq))))
        self.assertEqual(retained['resident'][lifecycle]['outside-prefix']['byKeyState'],
                         dict(keyed=1,invalid=1,unreported=1))
        self.assertEqual(retained['capture'][capture]['outside-prefix']['byKind'],
                         {'controller-wake':3,'controller-sleep':1})
        duplicate=groups['ambiguous']['duplicateRowsV1']['identical-bytes']['first']['resident']
        self.assertEqual(duplicate['firstRepeatV1']['member'],lifecycle+'.1')
        self.assertNotIn('firstDifferentV1',duplicate)
        mixed=check(make('duplicates',[(lifecycle,resident(seq)+resident(seq)+resident(seq,False)),
                                        (capture,detail(seq)),(capture+'.prev',detail(seq))]),old)
        self.assertEqual(list(mixed['byAttemptState']),['ambiguous'])
        pair=mixed['byAttemptState']['ambiguous']['duplicateRowsV1']['different-bytes']['first']
        self.assertEqual(pair['resident']['firstRepeatV1']['line'],2)
        self.assertEqual(pair['resident']['firstDifferentV1']['line'],3)
        self.assertEqual(pair['resident']['firstDifferentV1']['rawLineSha256'],hashlib.sha256(resident(seq,False)).hexdigest())
        self.assertEqual(pair['capture']['occurrences'],2)
        self.assertNotIn('firstRepeatV1',mixed['retainedByMemberV1']['resident'][lifecycle]['prefix']['first'])
        self.assertEqual(groups['same-key']['payloadChecksV1']['invalid-both']['attempts'],1)
        wake=dict(connectedMask=3,admittedMask=1,slots=[0,1],connectionEdgeSequence=9)
        edge=dict(rawMask=3,physicalMaskV1=1,previousAdmittedMask=0,admittedMask=1,live=True,cacheChanged=True)
        sleep=dict(reason='xinput-disconnect')
        off=dict(rawMask=2,physicalMaskV1=0,previousAdmittedMask=1,admittedMask=0,live=False,cacheChanged=False)
        cases=[(wake,edge,'consistent'),(sleep,off,'consistent'),
               (dict(wake,connectedMask=1,slots=[0]),edge,'mask-conflict'),
               (dict(wake,admittedMask=3),dict(edge,cacheChanged=False),'cache-and-mask-conflict'),
               (sleep,dict(off,cacheChanged=True),'cache-conflict'),
               (dict(wake,slots=[False,1]),edge,'invalid-resident'),
               (dict(wake,connectionEdgeSequence=True),edge,'invalid-resident'),
               (dict(sleep,reason='private-text'),off,'invalid-resident'),
               (wake,dict(edge,physicalMaskV1=2),'invalid-capture')]
        resident_rows=[];detail_rows=[]
        for i,(native,payload,_) in enumerate(cases,1):
            rising=payload['live']
            resident_rows.append(line(pid=37,event='gamepad-controller-'+('wake' if rising else 'sleep'),
                                      controllerReadAttemptV1=i,**native))
            detail_rows.append(line(writerPid=37,kind='controller-'+('wake' if rising else 'sleep'),
                                    reason='xinput-connect' if rising else 'xinput-disconnect',
                                    controllerEdgeV1=dict(payload,readAttemptSequenceV1=i),
                                    **({'slots':[0,1]} if rising else {})))
        checked=check(make('payload',[(lifecycle,b''.join(resident_rows)),(capture,b''.join(detail_rows))]))
        self.assertNotIn('private-text',json.dumps(checked))
        same=checked['byAttemptState']['same-key']
        self.assertEqual(same['attempts'],len(cases))
        for state,group in same['payloadChecksV1'].items():
            expected=[i for i,case in enumerate(cases) if case[-1]==state]
            self.assertEqual(group['attempts'],len(expected))
            for side,rows in [('resident',resident_rows),('capture',detail_rows)]:
                self.assertEqual(group['first'][side]['rawLineSha256'],hashlib.sha256(rows[expected[0]]).hexdigest())
        self.assertEqual(set(same['payloadChecksV1']),{case[-1] for case in cases})
        for tag,extra in [('bad',[(lifecycle+'.prev',b'{')]),('tail',[(capture+'.prev',b'[')])]:
            view=check(make(tag,files+extra))
            self.assertEqual(view['state'],'partial')
            self.assertNotIn('byAttemptState',view)
        with patch('route_log_field_returns._EdgeAttemptIndex',side_effect=lambda:_EdgeAttemptIndex(limit=2)):
            self.assertEqual(check(current)['state'],'index-limit')

    def test_router_capture_route_coverage_includes_retained_prefix(self):
        from route_log_field_returns import intake_against_exports,_LOG_EVIDENCE_LITERALS
        from sleep_field_retry_audit_test import availability,OPERATION,disk_metadata
        from sleep_field_retry_audit import NATIVE_BUILD_PREFIX
        fields={k.removesuffix('='):False for k in _LOG_EVIDENCE_LITERALS}
        refs={'ref':dict(expectedNativeSha256='a'*64,expectedCompiledMarker=NATIVE_BUILD_PREFIX+'a'*64,
            packageSha256='b'*64,logEvidenceStringsV1=dict(present=fields))}
        name='input-capture.jsonl'
        def line(**kw):
            row=dict(kind='hc-motion-runtime-admission',writerPid=20,t=180,pairProven=False,
                     writerProcessCreation100ns=OPERATION['writerProcessCreation100ns'])
            return json.dumps(dict(row,**kw)).encode()+b'\n'
        def make(tag,data,member=name,marker='a'):
            k,doc=availability(compiledMarker=NATIVE_BUILD_PREFIX+marker*64)
            manifest='processId=20\nappVersion=0.0.54\n'+disk_metadata('a'*64)+'exportOperation='+json.dumps(OPERATION)+'\n'
            return self.make_zip('route-coverage-'+tag,[(EXPORT_MANIFEST_NAME,manifest),(k,json.dumps(doc)),(member,data)])
        def check(path,**kw):
            with patch('route_log_field_returns._verified_deliveries',return_value=(refs,{},{})):
                return intake_against_exports(path,quick_exports=[('ref',self.directory)],**kw)
        def coverage(r):
            return r['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['motionAdmissionRouteV1']
        def runtime(r):
            return r['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['motionRuntimeEnabledV1']
        def edge_field(r):
            return r['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['controllerEdgeV1']
        wake=dict(kind='controller-wake',reason='xinput-connect',slots=[0,1])
        edge=dict(rawMask=3,previousAdmittedMask=0,admittedMask=1,live=True,cacheChanged=True)
        saved=line(**wake,controllerEdgeV1=edge)
        earlier=make('edge-earlier',saved,name+'.prev')
        event=dict(deckZeroAxesV1=True,activeBindingGeneration=2,sameBindingGeneration=False,currentBindingGeneration=False)
        sample=dict(kind='sample',inputSource='neptune-hid',imu=dict(imuActive=False),event=event)
        marked=line(**sample)
        baseline=make('axes-prefix',marked)
        capability=dict(schema=1,controllerProvider='neptune-hid',sourceRoute='controller-specific',
            deviceClass='HandheldCompanion.Devices.SteamDeck',deckTextV1=True,controllerSampleObserved=True)
        def observation(value,cap=capability,**kw):
            return line(**sample,controllerMotion=dict(sampleObserved=value),hcMatrixCandidate=dict(motionCapability=cap),**kw)
        from ai_log_reader import NEPTUNE_NO_SNAPSHOT_REASONS
        def missing(**patch):
            motion=dict(calibrationOwner='neptune-session',sampleObserved=False,processed=False,
                        sourcePairProven=False,orientationFinite=True)
            motion.update(patch)
            return line(**sample,controllerMotion=motion,hcMatrixCandidate=dict(motionCapability=
                dict(capability,controllerSampleObserved=motion['sampleObserved'])))
        seven=b''.join(missing(missingSelectionV1=r) for r in NEPTUNE_NO_SNAPSHOT_REASONS)
        for tag,data,state in [('all',seven,'reported'),('legacy',missing(),'absent'),
                ('wrong',missing(missingSelectionV1=['private']),'invalid'),
                ('seq',missing(seqV1=0,missingSelectionV1='motion-unobserved'),'conflict'),
                ('selected',missing(sampleObserved=True,missingSelectionV1='frame-unavailable'),'conflict'),
                ('mixed',seven+missing(),'mixed'),('tail',seven+b'{','partial')]:
            report=check(make('missing-selection-'+tag,data),capture_volume=True)
            field=report['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['missingSelectionV1']
            self.assertEqual(field,dict(packageString=False,archiveState=state),tag)
            groups=report['captureVolumeIntakeV1']['members'][name]['exportWriterDeckObservationsV1']
            self.assertNotIn('private',json.dumps(groups))
            if tag=='all':
                self.assertEqual({g['missingSelection'] for g in groups},set(NEPTUNE_NO_SNAPSHOT_REASONS))
                for g in groups:
                    ref=g['first']
                    raw=data[ref['byteOffset']:][:ref['byteLength']]
                    self.assertEqual(hashlib.sha256(raw).hexdigest(),ref['rawLineSha256'])
                    self.assertEqual(json.loads(raw)['controllerMotion']['missingSelectionV1'],g['missingSelection'])
        good=observation(True)
        conflict=observation(False)
        broken=observation(1,dict(capability,reason='duplicate'),t=99999)
        prev=make('capability-prefix',good)
        current=make('capability-current',good+conflict+broken+observation(False,writerPid=99))
        result=check(current,previous=prev,capture_volume=True)
        marker=result['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['deckTextV1']
        self.assertEqual(marker,dict(packageString=False,archiveState='mixed'))
        obs=result['captureVolumeIntakeV1']['members'][name]['exportWriterDeckObservationsV1']
        by_state={g['observation']:g for g in obs}
        self.assertEqual(sum(g['rows'] for g in obs),3)
        self.assertEqual(by_state['BothTrue']['region'],'prefix')
        self.assertEqual(by_state['Conflict']['first']['rawLineSha256'],hashlib.sha256(conflict).hexdigest())
        self.assertEqual(by_state['Conflict']['textMarker'],'reported')
        self.assertEqual(by_state['Invalid']['textMarker'],'invalid')
        self.assertEqual(by_state['Invalid']['tickVsExportStart'],'after')
        def axes(r):
            return r['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['deckZeroAxesV1']
        self.assertEqual(axes(check(baseline))['archiveState'],'row-not-inspected')
        bad=line(**dict(sample,event=dict(event,gyro={})))
        for tag,data,expected in [('ok',marked,'reported'),('foreign',line(**sample,writerPid=23),'no-writer-marker'),
                ('refresh',line(**sample,deckContextRefreshV1=True),'invalid'),('partial',marked+b'{','partial'),
                ('legacy',line(kind='sample'),'no-writer-marker'),('mixed',marked+bad,'mixed')]:
            r=check(make('axes-'+tag,data),capture_volume=True)
            self.assertEqual(axes(r),dict(packageString=False,archiveState=expected),tag)
        r=check(make('axes-next',marked+bad+line(**sample,t=99999)),previous=baseline,capture_volume=True)
        m=r['captureVolumeIntakeV1']['members'][name]
        self.assertEqual(m['inspectedBytes'],len(bad)+len(line(**sample,t=99999)))
        refs_by_line={g['first']['line']:g for g in m['exportWriterDeckZeroAxesV1']}
        self.assertEqual(set(refs_by_line),{1,2,3})
        self.assertEqual(refs_by_line[1]['region'],'prefix')
        self.assertEqual(refs_by_line[2]['state'],'invalid')
        self.assertEqual(refs_by_line[2]['first']['rawLineSha256'],hashlib.sha256(bad).hexdigest())
        self.assertEqual(refs_by_line[3]['tickVsExportStart'],'after')
        self.assertEqual(edge_field(check(earlier))['archiveState'],'row-not-inspected')
        for tag,data,expected in [('old',line(**wake),'absent'),('both',saved+line(**wake),'mixed'),
                ('wrong-pid',line(**wake,writerPid=37,controllerEdgeV1=edge),'no-writer-edge'),
                ('bad-mask',line(**wake,controllerEdgeV1=dict(edge,rawMask=True)),'invalid'),
                ('bad-slots',line(**wake,controllerEdgeV1=dict(edge,rawMask=1)),'conflict'),
                ('tail',saved+b'{','partial'),('empty',b'','empty-carrier')]:
            result=check(make('edge-'+tag,data),capture_volume=True)
            self.assertEqual(edge_field(result),dict(packageString=False,archiveState=expected),tag)
        retained=check(make('edge-retained',saved+line(kind='sample')),previous=earlier,capture_volume=True)
        self.assertEqual(edge_field(retained)['archiveState'],'reported')
        member=retained['captureVolumeIntakeV1']['members'][name]
        self.assertEqual([g['kind'] for g in member['groups']],['sample'])
        self.assertEqual(member['exportWriterControllerEdgesV1'][0]['region'],'prefix')
        self.assertEqual(retained['captureVolumeIntakeV1']['physicalMaskCoverageV1'],'absent')
        def mask_field(r):
            return r['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['physicalMaskV1']
        self.assertEqual(mask_field(retained),dict(packageString=False,archiveState='absent'))
        fields['physicalMaskV1']=True
        self.assertEqual(mask_field(check(earlier)),dict(packageString=True,archiveState='row-not-inspected'))
        for i,(mask,state) in enumerate([(3,'reported'),(2,'conflict'),(True,'invalid')]):
            row=line(**wake,controllerEdgeV1=dict(edge,physicalMaskV1=mask))
            actual=check(make('mask-'+str(i),row),capture_volume=True)
            self.assertEqual(mask_field(actual),dict(packageString=True,archiveState=state))
            view=actual['captureVolumeIntakeV1']
            self.assertEqual(view['physicalMaskCoverageV1'],state)
        mixed=check(make('mask-mixed',saved+row),previous=earlier,capture_volume=True)
        self.assertEqual(mixed['captureVolumeIntakeV1']['physicalMaskCoverageV1'],'mixed')
        fields['controllerEdgeV1']=True
        later=check(make('edge-later',saved*3),previous=earlier,capture_volume=True)
        self.assertEqual(edge_field(later),dict(packageString=True,archiveState='reported'))
        cells={g['region']:g for g in later['captureVolumeIntakeV1']['members'][name]['exportWriterControllerEdgesV1']}
        self.assertEqual(cells['prefix']['rows'],1)
        self.assertEqual(cells['outside-prefix']['rows'],2)
        self.assertEqual(cells['outside-prefix']['first']['line'],2)
        self.assertEqual(cells['outside-prefix']['last']['byteOffset'],len(saved)*2)
        self.assertEqual(cells['outside-prefix']['last']['rawLineSha256'],hashlib.sha256(saved).hexdigest())
        sleep=dict(kind='controller-sleep',reason='xinput-disconnect')
        off_edge=dict(edge,previousAdmittedMask=1,admittedMask=0,live=False)
        first_edge=line(**sleep,controllerEdgeV1=dict(off_edge,readAttemptSequenceV1=1<<32))
        baseline=make('edge-split',first_edge,name+'.prev')
        def attempt_field(r):
            return r['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['readAttemptSequenceV1']
        self.assertEqual(attempt_field(later),dict(packageString=False,archiveState='absent'))
        def resident_field(r):
            return r['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['controllerReadAttemptV1']
        self.assertEqual(resident_field(later),dict(packageString=False,archiveState='missing-carrier'))
        fields['controllerReadAttemptV1']=True
        def resident(**extra):
            return line(**dict(dict(event='gamepad-controller-wake',pid=20,connectionEdgeSequence=8),**extra))
        keyed=resident(controllerReadAttemptV1=4294967296)
        for tag,data,state in [('old',resident(),'absent'),('valid',keyed,'reported'),
                               ('both',keyed+resident(),'mixed'),('bool',resident(controllerReadAttemptV1=True),'invalid'),
                               ('tail',keyed+b'{','partial'),('empty',b'','empty-carrier'),
                               ('foreign',resident(pid=21,controllerReadAttemptV1=1),'no-writer-edge')]:
            result=check(make('resident-attempt-'+tag,data,'native-lifecycle.log'),capture_volume=True)
            self.assertEqual(resident_field(result),dict(packageString=True,archiveState=state))
            self.assertEqual(attempt_field(result)['archiveState'],'missing-carrier')
        fields['readAttemptSequenceV1']=True
        invalid_edge=line(**sleep,controllerEdgeV1=dict(off_edge,readAttemptSequenceV1=True))
        foreign_edge=line(**sleep,writerPid=21,controllerEdgeV1=off_edge)
        for tag,data,expected in [('middle',first_edge+invalid_edge+first_edge,'mixed'),
                ('invalid',invalid_edge,'invalid'),('foreign',foreign_edge,'no-writer-edge'),
                ('old',saved,'absent'),('damaged',first_edge+b'{','partial'),
                ('repeated',first_edge*2,'reported'),('empty',b'','empty-carrier')]:
            current=check(make('attempt-'+tag,data),capture_volume=True)
            self.assertEqual(attempt_field(current),dict(packageString=True,archiveState=expected))
        for seq,state in [(None,'unreported'),(True,'invalid'),(0,'invalid'),(1<<64,'invalid'),
                          (1<<32,'equal'),(1,'decreasing'),((1<<32)+1,'increasing')]:
            next_edge=saved if seq is None else line(**wake,controllerEdgeV1=dict(edge,readAttemptSequenceV1=seq))
            current=make('tie-'+str(seq),first_edge+next_edge)
            view=check(current,previous=baseline,capture_volume=True)['captureVolumeIntakeV1']['members'][name]
            ties=view['adjacentOppositeEdgesV1']
            self.assertEqual(list(ties),[state])
            pair=ties[state]['first']
            self.assertEqual([ref['region'] for ref in pair],['prefix','outside-prefix'])
            self.assertEqual(pair[0]['readAttemptSequenceV1'],1<<32)
            self.assertEqual(pair[1]['rawLineSha256'],hashlib.sha256(next_edge).hexdigest())
            self.assertEqual(sum(g['rows'] for g in view['groups']),1)
        for tag,second in [('foreign',line(**wake,writerPid=21)),('gap',line(kind='sample')+saved),
                           ('tick',line(**wake,t=181)),('same',first_edge),('tail',saved[:-1])]:
            view=check(make('non-tie-'+tag,first_edge+second),capture_volume=True)['captureVolumeIntakeV1']
            self.assertNotIn('adjacentOppositeEdgesV1',view['members'][name])
        def notice(**kw):
            return line(**dict(dict(kind='sample-pair-unproven',reason='motion-runtime-disabled',
                motionRuntimeEnabledV1=False,sourceLive=False,windowsSensorViewCurrent=True,
                gyro=True,accel=True,sameProvider=True,sameBindingGeneration=True,
                currentBindingGeneration=True,activeBindingGeneration=1,selectorBound=True,safeZero=True),**kw))
        old=line(kind='sample-pair-unproven',reason='motion-runtime-disabled')
        first=make('runtime-first',notice(),name+'.prev')
        self.assertEqual(runtime(check(first))['archiveState'],'row-not-inspected')
        for label,data,state in [('off',notice(),'reported'),('legacy',old,'absent'),
                ('mixed',notice()+old,'mixed'),('foreign',notice(writerPid=37),'no-writer-notice'),
                ('invalid',notice(motionRuntimeEnabledV1=0),'invalid'),
                ('conflict',notice(motionRuntimeEnabledV1=True),'conflict'),
                ('incomplete',notice()+b'{','partial'),('empty',b'','empty-carrier')]:
            report=check(make('runtime-'+label,data),capture_volume=True)
            self.assertEqual(runtime(report),dict(packageString=False,archiveState=state),label)
        fields['motionRuntimeEnabledV1']=True
        second=make('runtime-second',notice()+line(kind='sample'))
        self.assertEqual(runtime(check(second,previous=first,capture_volume=True)),
                         dict(packageString=True,archiveState='reported'))
        self.assertEqual(runtime(check(make('runtime-other',old),capture_volume=True)),
                         dict(packageString=True,archiveState='absent'))
        good=line(motionAdmissionRouteV1='neptune-snapshot')
        prior=make('prior',good,name+'.prev')
        now=make('now',good+line(kind='sample'))
        self.assertEqual(coverage(check(now))['archiveState'],'row-not-inspected')
        result=check(now,previous=prior,capture_volume=True)
        self.assertEqual(coverage(result),dict(packageString=False,archiveState='reported'))
        m=result['captureVolumeIntakeV1']['members'][name]
        self.assertEqual([g['kind'] for g in m['groups']],['sample'])
        first=m['exportWriterAdmissionsV1'][0]['first']
        self.assertEqual((first['byteOffset'],first['rawLineSha256']),(0,hashlib.sha256(good).hexdigest()))
        for tag,data,state in [('old',line(),'absent'),('mixed',line()+good,'mixed'),
                ('foreign',line(writerPid=21),'no-writer-admission'),
                ('invalid',line(motionAdmissionRouteV1=['private-route']),'invalid'),
                ('conflict',line(motionAdmissionRouteV1='legion-snapshot',pairProven=True),'conflict'),
                ('tail',good+b'{','partial'),('damage',b'[]\n'+good,'partial')]:
            result=check(make(tag,data),capture_volume=True)
            self.assertEqual(coverage(result)['archiveState'],state,tag)
            self.assertNotIn('private-route',json.dumps(result))
        bad_prefix=b'[]\n'+good
        partial=check(make('bad-prefix',bad_prefix+line(kind='sample')),capture_volume=True,
                      previous=make('bad-prior',bad_prefix))
        self.assertEqual(coverage(partial)['archiveState'],'partial')
        member=partial['captureVolumeIntakeV1']['members'][name]
        self.assertEqual((member['state'],member['admissionCoverage']),('reviewed','partial'))
        self.assertEqual(member['exportWriterAdmissionsV1'][0]['region'],'prefix')
        enabled=line(motionAdmissionRouteV1='neptune-snapshot',motionActionEnabled=True,
                     targetGyroEnabled=True,motionEnabled=True)
        disabled=line(motionAdmissionRouteV1='neptune-snapshot',motionActionEnabled=True,
                      targetGyroEnabled=False,motionEnabled=False)
        toggled=check(make('switch',enabled+enabled+disabled),previous=make('switch-old',enabled),capture_volume=True)
        member=toggled['captureVolumeIntakeV1']['members'][name]
        self.assertEqual({(g['region'],g['motionSwitchesV1'],g['first']['line']) for g in member['exportWriterAdmissionsV1']},
                         {('prefix','on/on/on',1),('outside-prefix','on/on/on',2),('outside-prefix','on/off/off',3)})
        self.assertEqual(sum(g['rows'] for g in member['groups']),2)
        self.assertEqual(coverage(toggled)['archiveState'],'reported')
        steam=line(motionAdmissionRouteV1='neptune-snapshot',triggerOwner='steam',
                   selectorObservationV1=dict(powerGeneration=2,sensorBindingGeneration=0))
        local=line(motionAdmissionRouteV1='neptune-snapshot',triggerOwner='ymcc')
        owners=check(make('owners',steam+local),previous=make('owner-prior',steam),capture_volume=True)
        member=owners['captureVolumeIntakeV1']['members'][name]
        self.assertEqual({(g['region'],g['triggerOwner']) for g in member['exportWriterAdmissionsV1']},
                         {('prefix','steam'),('outside-prefix','ymcc')})
        self.assertEqual([g['triggerOwner'] for g in member['groups']],['ymcc'])
        locators={g['region']:g['first'] for g in member['exportWriterAdmissionsV1']}
        self.assertEqual(locators['prefix']['selectorContextV1']['powerGeneration'],2)
        self.assertEqual(locators['prefix']['selectorContextV1']['sensorBindingGeneration'],0)
        self.assertNotIn('selectorContextV1',locators['outside-prefix'])
        def observation(r):
            return r['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']['selectorObservationV1']
        self.assertEqual(observation(owners),dict(packageString=False,archiveState='mixed'))
        fields['selectorObservationV1']=True
        valid=line(selectorObservationV1=dict(powerGeneration=1,sensorBindingGeneration=0))
        invalid=line(selectorObservationV1=dict(powerGeneration=True,sensorBindingGeneration=0))
        for tag,data,state in [('empty',b'','empty-carrier'),('legacy',line(),'absent'),
                ('foreign',line(writerPid=21),'no-writer-admission'),
                ('bad',invalid,'invalid'),('merged',valid+invalid,'mixed'),
                ('changed',valid+line(selectorObservationV1=dict(powerGeneration=2,sensorBindingGeneration=3)),'reported'),
                ('tail',valid+b'{','partial'),('overflow',line(selectorObservationV1=dict(
                    powerGeneration=1,sensorBindingGeneration=1<<64)),'invalid')]:
            actual=check(make('observation-'+tag,data),capture_volume=True)
            self.assertEqual(observation(actual),dict(packageString=True,archiveState=state),tag)
        distinct=line(selectorObservationV1=dict(powerGeneration=1,sensorBindingGeneration=2))
        sequence=valid+invalid+valid+valid+distinct+valid+distinct
        split_context=check(make('split-context',sequence),previous=make('context-prior',valid),capture_volume=True)
        view=split_context['captureVolumeIntakeV1']['members'][name]
        suffix,=view['groups']
        self.assertEqual(suffix['rows'],6)
        self.assertNotIn('selectorContextV1',suffix['first'])
        self.assertEqual(suffix['first']['line'],2)
        self.assertEqual(suffix['firstValidContextV1']['line'],3)
        self.assertEqual(suffix['firstDistinctContextV1']['line'],5)
        self.assertEqual(suffix['firstDistinctContextV1']['selectorContextV1']['sensorBindingGeneration'],2)
        retained={g['region']:g for g in view['exportWriterAdmissionsV1']}
        self.assertNotIn('firstDistinctContextV1',retained['prefix'])
        self.assertEqual(retained['outside-prefix'],dict(suffix,region='outside-prefix'))
        missing=check(make('no-carrier',valid,'unrelated.jsonl'),capture_volume=True)
        for field in (coverage,observation):
            self.assertEqual(field(missing)['archiveState'],'missing-carrier')
        split=check(make('more',good+good),previous=prior,capture_volume=True)
        member=split['captureVolumeIntakeV1']['members'][name]
        self.assertEqual([(a['region'],a['rows']) for a in member['exportWriterAdmissionsV1']],
                         [('outside-prefix',1),('prefix',1)])
        self.assertEqual(member['groups'][0]['rows'],1)
        self.assertNotIn('logEvidenceCoverageV1',check(make('wrong',good,marker='c'),
                         capture_volume=True)['exportComparisonV1'])

    def test_router_menu_capture_guides_independent_of_observed_rows(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='AI-READING-GUIDE.json'
        edge=dict(kinds=['controller-wake','controller-sleep'],
                  fields=['rawMask','previousAdmittedMask','admittedMask','live','cacheChanged'],
                  physicalDisconnectProven=False,systemSleepProven=False)
        pair=dict(kind='sample-pair-unproven',switch='motionRuntimeEnabledV1',sampleLossProven=False,
                  reasonOrder=['motionRuntimeEnabledV1','sourceLive','windowsSensorViewCurrent',
                               'sameProvider','currentBindingGeneration','selectorBound'])
        capture=dict(file='input-capture.jsonl',rotations=['.prev','.1','.previous'],
                     writer=['writerPid','writerProcessCreation100ns'],controllerEdgeV1=edge,windowsPair=pair)
        sidebar=dict(file='decky-sidebar.log',writer=['processPid','writerProcessCreation100ns'],
                     diagnosticSchema=2,event='connection-check',scope='steam-menu-completion',
                     sources=['ymcc-quick-access','ymcc-steam-button'],manualOpen='private-guide',
                     readReusedHealthy='private-guide',readSlotWaitMs='private-guide')
        menu=dict(native=dict(file='native-lifecycle.log',writer=['pid','writerProcessCreation100ns']),
                  sidebar=sidebar,timestampJoinAllowed=False,menuVisibilityProven=False)
        def make(tag,guide):
            return self.make_zip('event-guide-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name,json.dumps(guide))])
        obs=dict(kind='hc-motion-runtime-admission',receiptKind='hc-motion-selector-receipt',
                 fields=['powerGeneration','sensorBindingGeneration'],meaning='private-guide',
                 timestampJoinAllowed=False,runtimeBindingProven=False,controllerSampleProven=False)
        mask=dict(filterOrder=['rawMask','physicalMaskV1','admittedMask'],slotIdentityProven=False,
                  exclusionReasonProven=False,meaning='private-guide')
        attempt=dict(identity=['writerPid','writerProcessCreation100ns','controllerEdgeV1.readAttemptSequenceV1'],
                     timestampUnique=False,snapshotPublicationProven=False,physicalReconnectProven=False)
        peer=dict(file='native-lifecycle.log',events=['gamepad-controller-wake','gamepad-controller-sleep'],
                  identity=['pid','writerProcessCreation100ns','controllerReadAttemptV1'],
                  captureField='controllerEdgeV1.readAttemptSequenceV1',cacheSequenceIsReadAttempt=False,
                  timestampJoinAllowed=False,physicalReconnectProven=False)
        valid=dict(menuEvidenceV1=menu,captureEventsV1=dict(capture,selectorObservationV1=obs,
                   controllerEdgeV1=dict(edge,physicalMaskV1=mask,readAttemptSequenceV1=attempt,controllerReadAttemptV1=peer)))
        path=make('valid',valid)
        plain=intake_receipt(path)
        self.assertNotIn('eventGuideV1',plain)
        from route_log_field_returns import _guide_document
        with patch('route_log_field_returns._guide_document',wraps=_guide_document) as read:
            result=intake_receipt(path,neptune_status=True,menu_evidence=True,capture_volume=True)
            self.assertEqual(read.call_count,1)
        self.assertEqual(result['eventGuideV1']['guideSha256'],result['neptuneGuideV1']['guideSha256'])
        self.assertEqual(result['eventGuideV1']['sections'],dict(menu='recognized',controllerEdge='recognized',
                         windowsPair='recognized',selectorObservation='recognized',physicalMask='recognized',edgeAttempt='recognized',residentAttempt='recognized'))
        self.assertEqual(result['captureVolumeIntakeV1']['physicalMaskCoverageV1'],'missing-carrier')
        self.assertEqual(result['captureVolumeIntakeV1']['edgeAttemptCoverageV1'],'missing-carrier')
        for i,mutation in enumerate([dict(identity=['pid','writerProcessCreation100ns','connectionEdgeSequence']),
                                     dict(timestampJoinAllowed=0),dict(cacheSequenceIsReadAttempt=True),
                                     dict(captureField='private-guide'),dict(events=peer['events'][::-1])]):
            altered=dict(captureEventsV1=dict(capture,controllerEdgeV1=dict(edge,readAttemptSequenceV1=attempt,
                         controllerReadAttemptV1=dict(peer,**mutation))))
            sections=intake_receipt(make('resident-'+str(i),altered),capture_volume=True)['eventGuideV1']['sections']
            self.assertEqual((sections['edgeAttempt'],sections['residentAttempt']),('recognized','incompatible'))
        for i,mutation in enumerate([dict(identity=attempt['identity'][1:]),dict(timestampUnique=0),
                                     dict(snapshotPublicationProven=True),dict(physicalReconnectProven=None)]):
            altered=dict(captureEventsV1=dict(capture,controllerEdgeV1=dict(edge,readAttemptSequenceV1=dict(attempt,**mutation))))
            sections=intake_receipt(make('attempt-'+str(i),altered),capture_volume=True)['eventGuideV1']['sections']
            self.assertEqual((sections['controllerEdge'],sections['edgeAttempt']),('recognized','incompatible'))
        for i,mutation in enumerate([dict(filterOrder=mask['filterOrder'][::-1]),dict(slotIdentityProven=0),
                                      dict(exclusionReasonProven=True)]):
            altered=dict(captureEventsV1=dict(capture,controllerEdgeV1=dict(edge,physicalMaskV1=dict(mask,**mutation))))
            sections=intake_receipt(make('mask-'+str(i),altered),capture_volume=True)['eventGuideV1']['sections']
            self.assertEqual((sections['controllerEdge'],sections['physicalMask']),('recognized','incompatible'))
        self.assertEqual(result['captureVolumeIntakeV1']['selectorObservationStateV1'],'missing-carrier')
        for i,mutation in enumerate([dict(timestampJoinAllowed=0),dict(runtimeBindingProven=True),
                dict(controllerSampleProven=None),dict(fields=obs['fields'][::-1]),dict(receiptKind='private-guide')]):
            altered=dict(captureEventsV1=dict(capture,selectorObservationV1=dict(obs,**mutation)))
            metadata=intake_receipt(make('selector-'+str(i),altered),capture_volume=True)['eventGuideV1']
            self.assertEqual(metadata['sections']['selectorObservation'],'incompatible')
            self.assertNotIn('private-guide',json.dumps(metadata))
        self.assertEqual(result['captureVolumeIntakeV1']['controllerEdgeCoverageV1'],'missing-carrier')
        self.assertEqual(result['menuEvidenceV1']['state'],'not-reported')
        self.assertNotIn('private-guide',json.dumps(result))
        self.assertEqual(broadcast_summary(result,brief=True),broadcast_summary(plain,brief=True))
        bad=dict(menuEvidenceV1=dict(menu,sidebar=dict(sidebar,diagnosticSchema=2.0)),
                 captureEventsV1=dict(capture,controllerEdgeV1=dict(edge,systemSleepProven=0)))
        changed=intake_receipt(make('bad',bad),menu_evidence=True,capture_volume=True)
        self.assertEqual(changed['eventGuideV1']['sections'],dict(menu='incompatible',controllerEdge='incompatible',
                         windowsPair='recognized',selectorObservation='absent',physicalMask='absent',edgeAttempt='absent',residentAttempt='absent'))
        legacy=intake_receipt(make('old',{}),capture_volume=True)
        self.assertEqual(legacy['eventGuideV1']['sections'],dict(controllerEdge='absent',windowsPair='absent',
                         selectorObservation='absent',physicalMask='absent',edgeAttempt='absent',residentAttempt='absent'))

    def test_router_neptune_guide_is_metadata_not_field_proof(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        pointer=(b'neptuneInputJoinV1=gyro-motion-samples.log gyro-status-second -> input-capture.jsonl '
                 b'controller-family-imu; see AI-READING-GUIDE.json neptuneMotionV1.inputComparisonV1; not delivery proof\n')
        name='AI-READING-GUIDE.json'
        contract=dict(input='neptuneReceiptV1.notReadyAxesV1',axisOrder=['dps.x','dps.y','dps.z','g.x','g.y','g.z'],
                      outputProven=False,deliveryProven=False)
        def doc(**changes):
            return json.dumps(dict(neptuneMotionV1=dict(inputComparisonV1=dict(contract,**changes)),
                                   note='private-guide')).encode()
        for tag,ptr,files,link,guide in [
                ('absent',b'',[],'absent','absent'),
                ('legacy',b'',[(name,b'{}')],'absent','no-neptune-section'),
                ('old',b'',[(name,b'{"neptuneMotionV1":{}}')],'absent','no-input-contract'),
                ('current',pointer,[(name,doc())],'recognized','recognized'),
                ('wrong-order',pointer,[(name,doc(axisOrder=contract['axisOrder'][::-1]))],'recognized','incompatible'),
                ('wrong-bool',pointer,[(name,doc(outputProven=0))],'recognized','incompatible'),
                ('repeat',pointer*2,[(name,doc())],'ambiguous','recognized'),
                ('alias',pointer,[(name,doc()),(name.lower(),doc())],'recognized','ambiguous'),
                ('oversize',pointer,[(name,b' '*(1024**2+1))],'recognized','over-budget'),
                ('bad',b'neptuneInputJoinV1=private-guide\n',[(name,b'{"x":1,"x":2}')],'unrecognized','invalid')]:
            path=self.make_zip('guide-'+tag,[(EXPORT_MANIFEST_NAME,manifest+b'\n'+ptr),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*files])
            self.assertNotIn('neptuneGuideV1',intake_receipt(path))
            result=intake_receipt(path,neptune_status=True)
            view=result['neptuneGuideV1']
            self.assertEqual((view['manifestReference'],view['guideState']),(link,guide),tag)
            if guide in ('absent','ambiguous','over-budget','invalid'):
                event_view=intake_receipt(path,capture_volume=True)['eventGuideV1']
                self.assertEqual(event_view['guideState'],guide)
                self.assertNotIn('sections',event_view)
            self.assertFalse(result['fieldBehaviorProven'])
            self.assertNotIn('private-guide',json.dumps(result))
            self.assertEqual(broadcast_summary(result)['state'],'draft')
            if tag=='current':
                self.assertEqual(view['guideSha256'],hashlib.sha256(doc()).hexdigest())

    def test_router_windows_receipt_ages_not_neptune_or_processing_time(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest(tick='5000')
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion-samples.log'
        def row(**extra):
            base=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=37,
                writerProcessCreation100ns=op['writerProcessCreation100ns'],sourceFamily='winrt',
                windowsView=dict(schema=1,route='default'),sampleTickMs=4900,processorReady=True,
                gyroReceiptAgeMs=1500,accelReceiptAgeMs=1501)
            return json.dumps(dict(base,**extra)).encode()+b'\n'
        def make(tag,lines):
            return self.make_zip('ages-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name,b''.join(lines))])
        lines=[row(),row(),row(accelReceiptAgeMs=4200),row(gyroReceiptAgeMs=True,accelReceiptAgeMs=None),
               row(windowsView=dict(schema=1,route='private'),sampleTickMs=5000,processorReady=False),
               row(gyroReceiptAgeMs=5100,sampleTickMs=5100),row(sourceFamily='neptune-hid'),
               row(writerPid=38),row(writerProcessCreation100ns='99'),row(windowsView=None),
               row(windowsView=dict(schema=True,route='default')),row(windowsView=dict(schema=1,route='private-note'))]
        result=intake_receipt(make('current',lines),previous=make('prior',lines[:1]),neptune_status=True)
        ages=result['neptuneStatusIntakeV1']['members'][name]['windowsReceiptAgesV1']
        self.assertNotIn('private-note',json.dumps(ages))
        groups={g['first']['line']:g for g in ages['groups']}
        self.assertEqual(set(groups),{1,2,4,5,6})
        self.assertEqual(groups[1]['region'],'prefix')
        self.assertEqual((groups[2]['gyro'],groups[2]['accel'],groups[2]['rows']),('within','over',2))
        self.assertEqual(groups[2]['peak']['rawLineSha256'],hashlib.sha256(lines[2]).hexdigest())
        self.assertEqual(groups[2]['maxReportedAgeMs'],4200)
        self.assertEqual((groups[4]['gyro'],groups[4]['accel']),('invalid','unknown'))
        self.assertNotIn('peak',groups[4])
        self.assertEqual((groups[5]['route'],groups[5]['processor'],groups[5]['tickVsExportStart']),('private','not-ready','tied'))
        self.assertEqual((groups[6]['gyro'],groups[6]['tickVsExportStart']),('invalid','after'))
        self.assertEqual(groups[1]['ageGateV1'],'unreported')
        def gate(value,route='default',**kw):
            return row(windowsView=dict(schema=1,route=route,windowsAgeGateV1=value),**kw)
        ok=dict(checkedAt=4899,accepted=True)
        reject=dict(checkedAt=4900,accepted=False)
        samples=[gate(ok),gate(reject,processorReady=False),gate(None,processorReady=False),
                 gate(dict(ok,checkedAt=4901)),gate(reject),gate(reject,'private',processorReady=False),
                 gate(dict(ok,accepted=False),processorReady=False),gate(dict(ok,accepted=1)),
                 gate(ok,'private',gyroReceiptAgeMs=2100)]
        result=intake_receipt(make('checked',samples),neptune_status=True)
        ages=result['neptuneStatusIntakeV1']['members'][name]['windowsReceiptAgesV1']
        groups={g['first']['line']:g for g in ages['groups']}
        self.assertEqual((groups[1]['ageGateV1'],groups[1]['ageAtCheckV1']),('accepted','within'))
        self.assertEqual(groups[1]['first']['atCheckV1']['accelReceiptAgeMs'],1500)
        self.assertEqual((groups[2]['ageGateV1'],groups[2]['ageAtCheckV1']),('rejected','over'))
        self.assertEqual(groups[3]['ageGateV1'],'not-checked')
        self.assertEqual((groups[4]['ageGateV1'],groups[4]['rows']),('invalid',2))
        self.assertEqual([groups[i]['ageGateV1'] for i in (5,6,7)],['conflict']*3)
        self.assertEqual((groups[9]['ageGateV1'],groups[9]['ageAtCheckV1']),('accepted','over'))
        view=dict(schema=1,route='default',bindingGeneration=4,choiceGeneration=5)
        def sample(i,**changes):
            return row(**dict(dict(windowsView=view,gyroSeq=10,accelSeq=5,gyroStatusAdmissionV1=i,
                                   sampleTickMs=1000*i,gyroReceiptAgeMs=1000*i-900,accelReceiptAgeMs=1000*i-850),**changes))
        def runs(tag,records,previous=None):
            r=intake_receipt(make('span-'+tag,records),previous=previous,neptune_status=True)
            return r['neptuneStatusIntakeV1']['members'][name]['windowsReceiptAgesV1'].get('longestRepeatedPairV1',[])
        records=[sample(i) for i in range(1,9)]
        found=runs('split',records,make('span-prefix',records[:2]))
        self.assertEqual({(g['region'],g['tickVsExportStart']):(g['rows'],g['spanMs']) for g in found},
                         {('prefix','before'):(2,1000),('outside-prefix','before'):(2,1000),
                          ('outside-prefix','after'):(3,2000)})
        late=next(g for g in found if g['tickVsExportStart']=='after')
        self.assertEqual((late['first']['line'],late['last']['line'],late['gyroReceiptTick'],late['accelReceiptTick']),
                         (6,8,900,850))
        self.assertEqual(late['last']['rawLineSha256'],hashlib.sha256(records[-1]).hexdigest())
        for i,change in enumerate([dict(gyroSeq=11),dict(accelSeq=True),dict(gyroStatusAdmissionV1=3),
                dict(gyroStatusAdmissionV1=2**53-1),dict(accelReceiptAgeMs=1100),dict(writerPid=38),
                dict(gyroReceiptAgeMs=None),dict(windowsView=dict(view,bindingGeneration=5)),
                dict(windowsView=dict(view,choiceGeneration=7)),dict(windowsView=dict(view,route='private')),
                dict(sampleTickMs=1000,gyroReceiptAgeMs=100,accelReceiptAgeMs=150)]):
            self.assertEqual(runs(str(i),[records[0],sample(2,**change)]),[])
        self.assertEqual(runs('gap',[records[0],b'{}\n',records[1]]),[])
        self.assertEqual(runs('family',[records[0],sample(2,sourceFamily='sensorapi')]),[])
        self.assertEqual(runs('missing-family',[sample(i,sourceFamily='') for i in (1,2)]),[])
        self.assertEqual(runs('unknown-family',[sample(i,sourceFamily='private-provider') for i in (1,2)]),[])
        def progress(tag,records,previous=None):
            r=intake_receipt(make('progress-'+tag,records),previous=previous,neptune_status=True)
            return r['neptuneStatusIntakeV1']['members'][name]['windowsReceiptAgesV1'].get('adjacentProgressV1',[])
        changes=[sample(1),sample(2,gyroSeq=11,gyroReceiptAgeMs=1000),
                 sample(3,gyroSeq=12,gyroReceiptAgeMs=1900),sample(4,gyroSeq=13,gyroReceiptAgeMs=2900,
                                                              accelReceiptAgeMs=3100)]
        steps=progress('both',changes)
        kinds={(g['gyro'],g['accel']):g for g in steps}
        self.assertEqual(set(kinds),{('advanced','repeated'),('advanced-tied-tick','same-sequence-new-tick')})
        advancing=kinds['advanced','repeated']
        self.assertEqual(advancing['pairs'],2)
        self.assertEqual(advancing['first']['previous']['gyroReceiptTick'],900)
        self.assertEqual(advancing['first']['current']['gyroReceiptTick'],1000)
        self.assertEqual(advancing['first']['current']['rawLineSha256'],hashlib.sha256(changes[1]).hexdigest())
        regression,=progress('reversed',[sample(1),sample(2,gyroSeq=9,accelSeq=6,accelReceiptAgeMs=1200)])
        self.assertEqual((regression['gyro'],regression['accel']),('regression','regression'))
        self.assertEqual(progress('cut',changes[:2],make('progress-prior',changes[:1])),[])
        self.assertEqual(progress('start',[sample(4),sample(5),sample(6)]),[])
        self.assertEqual(progress('binding',[sample(1),sample(2,windowsView=dict(view,bindingGeneration=6))]),[])
        self.assertEqual(progress('gap',[sample(1),b'{}\n',sample(2)]),[])
        for tag,other in [('conflict',sample(2,gyroSeq=19)),('damaged',b'{')]:
            path=self.make_zip('age-rotation-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),
                (name,records[0]+records[1]),(name+'.1',other)])
            result=intake_receipt(path,neptune_status=True)['neptuneStatusIntakeV1']
            ages=result['members'][name]['windowsReceiptAgesV1']
            self.assertNotIn('adjacentProgressV1',ages)
            self.assertNotIn('longestRepeatedPairV1',ages)
            self.assertTrue(ages['progressWithheldV1'])
            self.assertEqual(sum(group['rows'] for group in ages['groups']),2)
        self.assertEqual(progress('short',[sample(1),sample(2,sampleTickMs=1999)]),[])
        contract=dict(file=name,event='gyro-status-second',field='windowsView.windowsAgeGateV1',
                      fields=['checkedAt','accepted'],statusClock='sampleTickMs',ages=['gyroReceiptAgeMs','accelReceiptAgeMs'],
                      thresholdMs=1500,nullMeans='not-checked',missingMeans='unknown',processingCompleteProven=False,
                      deliveryProven=False)
        for i,mutation in enumerate([{},dict(thresholdMs=1500.0),dict(deliveryProven=0),
                                     dict(missingMeans='not-checked'),dict(statusClock='private-note')]):
            guide=json.dumps(dict(windowsAgeGateV1=dict(contract,**mutation)))
            path=self.make_zip('age-guide-'+str(i),[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),('AI-READING-GUIDE.json',guide)])
            meta=intake_receipt(path,neptune_status=True)['neptuneGuideV1']
            self.assertEqual(meta['windowsAgeContractV1'],'incompatible' if mutation else 'recognized')
            self.assertEqual(meta['guideState'],'no-neptune-section')
            self.assertNotIn('private-note',json.dumps(meta))

    def test_router_neptune_frame_volume_separates_periodic_edges_and_overlap(self):
        from route_log_field_returns import intake_receipt
        def frame(tick,kind='periodic',pid=37):
            row=dict(writerPid=pid,pid=pid,writerProcessCreation100ns='134409080606891189',
                     writerEnvelopeSchema=1,event='input-host-frame-evidence',diagnosticOnly=True,
                     formatVersion=2,hostActive=True,observedTick=tick,powerGeneration=1,
                     diagnosticRecoveryReoffer=False,snapshotReason=kind,source=dict(live=True,
                     inputSource='neptune-hid',snapshotKnown=True,readContextStable=True,
                     powerGeneration=1,readAttemptSequence=2,topologyGeneration=1,admittedMask=0,
                     neptuneReadOmissionV1='motion-unobserved'))
            if kind=='periodic': row['frameScopeSchema']=1
            if kind=='failure': row['success']=False
            return json.dumps(row).encode()+b'\r\n'
        events='virtual-gamepad.log'
        frames='virtual-gamepad-frames.log'
        def make(tag,ordinal,tick,files):
            manifest=self.manifest(str(ordinal),tick=str(tick))
            op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
            return self.make_zip('deck-volume-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*files])
        old=frame(80)
        edge=frame(101,'state-change')
        tied=frame(200)
        later=frame(201)
        fail=frame(160,'failure')
        prior=make('old',1,100,[(events,old),(events+'.1',old+edge),(frames,old)])
        now=make('now',2,200,[(events+'.1',old+edge+fail),(frames,old+tied+later+frame(190,pid=38)),
                              (events,old),(frames+'.1',later)])
        self.assertNotIn('neptuneStatusIntakeV1',intake_receipt(now))
        view=intake_receipt(now,previous=prior,neptune_status=True)['neptuneStatusIntakeV1']['frameKeysV1']
        self.assertEqual(view['state'],'reported')
        volume=view['frameVolumeV1']
        self.assertEqual(volume['previousZipSha256'],hashlib.sha256(prior.read_bytes()).hexdigest())
        member=volume['members'][events+'.1']
        self.assertEqual(member['matchedPrefixBytes'],len(old+edge))
        self.assertEqual(member['groups'][0]['kind'],'periodic')
        self.assertEqual(member['groups'][1]['kind'],'state-change')
        self.assertEqual(member['groups'][1]['region'],'matched-prefix')
        self.assertEqual(member['groups'][2]['kind'],'explicit-failure')
        self.assertEqual(member['groups'][2]['region'],'outside-prefix')
        self.assertEqual(member['groups'][2]['first']['byteOffset'],len(old+edge))
        self.assertEqual(volume['members'][events]['groups'][0]['region'],'matched-prefix')
        groups=volume['members'][frames]['groups']
        self.assertEqual([(g['period'],g['region'],g['bytes']) for g in groups],
            [('before','matched-prefix',len(old)),('tied','outside-prefix',len(tied)),('after','outside-prefix',len(later))])
        self.assertEqual(groups[2]['first']['rawLineSha256'],hashlib.sha256(later).hexdigest())
        self.assertEqual(view['members'][frames]['counts'],{'omitted:motion-unobserved':2})
        self.assertNotIn(frames+'.1',view['members'])
        self.assertEqual(volume['members'][frames+'.1']['groups'][0]['period'],'after')
        late=intake_receipt(make('late',3,200,[(frames,later)]),neptune_status=True)
        self.assertEqual(late['neptuneStatusIntakeV1']['frameKeysV1']['state'],'no-eligible-frame')
        no_lf=make('no-lf',1,100,[(events,old.rstrip())])
        unbound=intake_receipt(now,previous=no_lf,neptune_status=True)['neptuneStatusIntakeV1']['frameKeysV1']
        self.assertEqual(unbound['frameVolumeV1']['members'][events]['matchedPrefixBytes'],0)

    def test_router_neptune_fields_require_same_build_and_writer(self):
        from route_log_field_returns import intake_against_exports,_LOG_EVIDENCE_LITERALS
        from sleep_field_retry_audit_test import availability,OPERATION,disk_metadata
        from sleep_field_retry_audit import NATIVE_BUILD_PREFIX
        fields={k.removesuffix('='):True for k in _LOG_EVIDENCE_LITERALS}
        fields['neptuneProcessorPathV1']=False
        refs={'ref':dict(expectedNativeSha256='a'*64,expectedCompiledMarker=NATIVE_BUILD_PREFIX+'a'*64,
            packageSha256='b'*64,logEvidenceStringsV1=dict(present=fields))}
        name='gyro-motion-samples.log'
        row=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=20,
            writerProcessCreation100ns=OPERATION['writerProcessCreation100ns'],sampleTickMs=180,
            sourceFamily='neptune-hid',neptuneSampleCurrent=False,neptuneSelectionV1='motion-unobserved',
            processorReady=False,hostAlive=False)
        def line(**extra):
            return json.dumps(dict(row,**extra)).encode()+b'\r\n'
        def check(tag,data,marker='a',lifecycle=None,events=None,frames=()):
            k,doc=availability(compiledMarker=NATIVE_BUILD_PREFIX+marker*64)
            manifest='processId=20\nappVersion=0.0.54\n'+disk_metadata('a'*64)+'exportOperation='+json.dumps(OPERATION)+'\n'
            files=[(EXPORT_MANIFEST_NAME,manifest),(k,json.dumps(doc)),(name,data)]
            if events is not None:
                files.append(('gyro-motion.log',events))
            if lifecycle is not None:
                files.append(('native-lifecycle.log',lifecycle))
            p=self.make_zip('status-coverage-'+tag,files+list(frames))
            with patch('route_log_field_returns._verified_deliveries',return_value=(refs,{},{})):
                return intake_against_exports(p,quick_exports=[('ref',self.directory)],neptune_status=True)
        def coverage(r):
            return r['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']
        good=line(neptunePairGateV1='no-snapshot',neptuneProcessorPathV1='no-snapshot',
                  gyroStatusAdmissionV1=1,gyroHostBindingV1='no-handle')
        foreign=line(writerPid=21,gyroHostBindingV1='private')
        r=check('bound',foreign+good)
        self.assertEqual(coverage(r)['neptuneProcessorPathV1'],dict(packageString=False,archiveState='reported'))
        self.assertEqual(coverage(r)['gyroHostBindingV1']['archiveState'],'reported')
        self.assertEqual(coverage(r)['outputNeutralPlanV1']['archiveState'],'absent')
        self.assertEqual(coverage(r)['busTicksV1']['archiveState'],'no-eligible-status')
        self.assertEqual(coverage(r)['neptuneReadOmissionV1']['archiveState'],'missing-carrier')
        frame_name='virtual-gamepad-frames.log'
        def frame(reason=None,source_patch=None,**extra):
            source=dict(live=True,inputSource='neptune-hid',readContextStable=True,snapshotKnown=True,
                        powerGeneration=1,readAttemptSequence=2,topologyGeneration=1,admittedMask=0)
            if reason is not None: source['neptuneReadOmissionV1']=reason
            source.update(source_patch or {})
            data=dict(writerEnvelopeSchema=1,writerPid=20,writerProcessCreation100ns=OPERATION['writerProcessCreation100ns'],
                event='input-host-frame-evidence',pid=20,diagnosticOnly=True,formatVersion=2,hostActive=True,
                observedTick=192,powerGeneration=1,snapshotReason='periodic',frameScopeSchema=1,
                diagnosticRecoveryReoffer=False,source=source)
            return json.dumps(dict(data,**extra)).encode()+b'\r\n'
        absent=frame()
        key=frame(source_patch=dict(neptuneReadV1=[2,180,3,0]))
        omit=frame('motion-unobserved')
        other=frame('private',writerProcessCreation100ns='12')+frame('private',observedTick=193)
        def no_sample(tag,body,frames):
            checked=check('no-sample-'+tag,body,frames=[(frame_name,frames)])
            join=checked['neptuneStatusIntakeV1']['frameKeysV1']['noSampleJoinV1']
            self.assertEqual(coverage(checked)['neptuneNoSampleReadV1'],
                             dict(packageString=True,archiveState=join['statusCoverage']))
            return join
        def rejected(**extra):
            return line(**dict(dict(neptuneNoSampleReadV1=[1,1,2],neptunePairGateV1='no-snapshot',
                neptuneProcessorPathV1='no-snapshot'),**extra))
        unselected=rejected()
        selected_same=line(neptuneSampleCurrent=True,neptuneSelectionV1='current',
            neptuneReceiptV1=dict(sequence=1,revision=3,powerGeneration=1,rawGeneration=2,
                                 capturedTickMs=170,ageMs=10,frameReadV1=dict(topology=1,attempt=2)))
        for tag,body,frames,expected in [
                ('also-selected',unselected+selected_same,omit,'also-selected'),
                ('mixed-gate',unselected+rejected(neptunePairGateV1='admitted'),omit,'conflicting-status'),
                ('mixed-gate-first',rejected(neptunePairGateV1='admitted')+unselected,omit,'conflicting-status'),
                ('mixed-mask',unselected,omit+frame(source_patch=dict(admittedMask=1)),'multiple-frames'),
                ('only-mask',unselected,frame(source_patch=dict(admittedMask=1)),'mask-conflict'),
                ('unknown-mask',unselected,frame(source_patch=dict(admittedMask=True)),'invalid'),
                ('exact',unselected,omit,'same-omission'),
                ('revision',rejected(neptuneSelectionV1='revision-unavailable'),frame('no-revision'),'same-omission'),
                ('other-key',unselected,frame('motion-unobserved',dict(readAttemptSequence=3)),'no-observed-frame'),
                ('power',rejected(neptuneNoSampleReadV1=[2,1,2]),omit,'no-observed-frame'),
                ('topology',rejected(neptuneNoSampleReadV1=[1,2,2]),omit,'no-observed-frame'),
                ('earlier',unselected,frame('motion-unobserved',observedTick=179),'earlier-frame'),
                ('later-clock',unselected,frame('motion-unobserved',dict(readStartedTick=181,readCompletedTick=182)),'clock-conflict'),
                ('twice',unselected*2,omit,'repeated-status'),
                ('multiple',unselected,omit*2,'multiple-frames'),
                ('other-process',unselected,other,'no-observed-frame'),
                ('key-conflict',unselected,key,'reason-conflict'),
                ('different-reason',unselected,frame('no-revision'),'reason-conflict'),
                ('legacy',unselected,absent,'unreported'),
                ('rejected',rejected(neptuneSelectionV1='submission-check-rejected'),key,'submission-check-only')]:
            joined=no_sample(tag,body,frames)
            self.assertEqual(joined['byRead'],{expected:1},tag)
            if expected in ('also-selected','conflicting-status','repeated-status','multiple-frames'):
                pair=joined['firstByState'][expected]
                left,right=('frame','otherFrame') if expected=='multiple-frames' else ('status','otherStatus')
                data=frames if left=='frame' else body
                self.assertEqual({pair[left]['line'],pair[right]['line']},{1,2},tag)
                for field in (left,right):
                    ref=pair[field]
                    raw=data[ref['byteOffset']:ref['byteOffset']+ref['byteLength']]
                    self.assertEqual(ref['rawLineSha256'],hashlib.sha256(raw).hexdigest())
            if tag=='exact':
                self.assertEqual(joined['statusCoverage'],'reported')
                ref=joined['firstByState'][expected]
                self.assertEqual(ref['status']['rawLineSha256'],hashlib.sha256(body).hexdigest())
                self.assertEqual(ref['frame']['rawLineSha256'],hashlib.sha256(frames).hexdigest())
        for tag,body,frames in [('bad-frame',unselected,omit+b'{'),('bad-status',unselected+b'{',omit)]:
            partial=no_sample(tag,body,frames)
            self.assertEqual(partial['state'],'partial')
            self.assertEqual(partial['statusCoverage'],'partial' if tag=='bad-status' else 'reported')
            self.assertNotIn('byRead',partial)
        for tag,body,reason in [('legacy-status',good,'no-key'),('flag',rejected(neptuneNoSampleReadV1=[1,True,2]),'invalid'),
                ('zero',rejected(neptuneNoSampleReadV1=[1,0,2]),'invalid'),
                ('gate',rejected(neptunePairGateV1='admitted'),'conflict')]:
            result=no_sample(tag,body,omit)
            self.assertEqual(result['statusRows'],{reason:1},tag)
            self.assertEqual(result['statusCoverage'],reason,tag)
            self.assertEqual(result['state'],'no-indexed-read')
        from route_log_field_returns import _NoSampleReads
        with patch.object(_NoSampleReads,'limit',1):
            for tag,payload in [('two-keys',unselected+rejected(neptuneNoSampleReadV1=[1,1,3])),
                                ('two-blockers',unselected+selected_same+rejected(neptuneNoSampleReadV1=[1,1,3],processorReady=True))]:
                bounded=no_sample(tag,payload,omit)
                self.assertEqual(bounded['state'],'index-limit')
                self.assertNotIn('byRead',bounded)
        cases=[('reported',other+key+omit,'reported'),('legacy',absent,'unreported'),
               ('mixed',omit+absent,'mixed'),('invalid',frame('private'),'invalid'),
               ('conflict',frame('no-tick',dict(neptuneReadV1=[2,180,3,0])),'invalid'),
               ('foreign',other,'no-eligible-frame'),('mask',frame(source_patch=dict(admittedMask=1)),'no-eligible-frame'),
               ('key',key,'key-only'),('bad',omit+b'{','partial'),('misplaced',frame(success=False),'partial')]
        for tag,body,expected in cases:
            checked=check('omit-'+tag,good,frames=[(frame_name,body)])
            self.assertEqual(coverage(checked)['neptuneReadOmissionV1'],dict(packageString=True,archiveState=expected),tag)
            detail=checked['neptuneStatusIntakeV1']['frameKeysV1']
            self.assertNotIn('private',json.dumps(detail))
            if tag=='reported':
                lane=detail['members'][frame_name]
                self.assertEqual(lane['counts'],{'key':1,'omitted:motion-unobserved':1})
                witness=lane['firstByState']['omitted:motion-unobserved']
                self.assertEqual((witness['line'],witness['byteOffset'],witness['rawLineSha256']),
                                 (4,len(other+key),hashlib.sha256(omit).hexdigest()))
        alias=check('omit-alias',good,frames=[(frame_name,omit),(frame_name.upper(),omit)])
        self.assertEqual(coverage(alias)['neptuneReadOmissionV1']['archiveState'],'partial')
        self.assertNotIn('logEvidenceCoverageV1',check('omit-other',good,'c',frames=[(frame_name,omit)])['exportComparisonV1'])
        def bus(**changes):
            receipt=dict(sequence=1,revision=4,powerGeneration=1,rawGeneration=2,capturedTickMs=170,
                         ageMs=10,frameReadV1=dict(attempt=9,topology=1))
            receipt.update(changes)
            return line(neptuneSampleCurrent=True,neptuneSelectionV1='current',neptuneReceiptV1=receipt)
        stamped=bus(busTicksV1=[171,172])
        for tag,body,expected in [('valid',stamped,'reported'),('legacy',bus(),'absent'),
                ('mixed',stamped+bus(),'mixed'),('bad',bus(busTicksV1=[True,172]),'invalid'),
                ('time',bus(busTicksV1=[170,181]),'out-of-order'),
                ('key',bus(busTicksV1=[171,172],frameReadV1=None),'unqualified'),
                ('age',bus(busTicksV1=[171,172],ageMs=9),'unqualified'),
                ('foreign',line(writerPid=21),'no-writer-status'),('tail',stamped+b'{','partial')]:
            self.assertEqual(coverage(check('bus-'+tag,body))['busTicksV1'],
                             dict(packageString=True,archiveState=expected),tag)
        for value in ('none','deck-ui','cleanup','deck-ui+cleanup','other-neutral'):
            data=line(outputNeutralPlanV1=value)+line(writerPid=21,outputNeutralPlanV1='private')
            neutral=check('neutral-'+value,data)
            self.assertEqual(coverage(neutral)['outputNeutralPlanV1'],dict(packageString=True,archiveState='reported'))
            fields=neutral['neptuneStatusIntakeV1']['members'][name]['exportWriterFieldsV1']
            self.assertEqual(fields['outputNeutralPlanV1']['plansByRegionV1'],{'outside-prefix':{value:1}})
        for tag,change,expected in [('bad',dict(outputNeutralPlanV1=['private']),'invalid'),
                 ('tick',dict(outputNeutralPlanV1='cleanup',sampleTickMs=True),'unqualified'),
                 ('other',dict(outputNeutralPlanV1='none',sourceFamily=''),'reported')]:
            neutral=check('neutral-'+tag,line(**change))
            self.assertEqual(coverage(neutral)['outputNeutralPlanV1']['archiveState'],expected)
            self.assertNotIn('private',json.dumps(neutral))
        self.assertEqual(coverage(r)['notReadyAxesV1']['archiveState'],'no-eligible-status')
        self.assertEqual(coverage(r)['neptuneSourceReadV1']['archiveState'],'missing-carrier')
        self.assertEqual(coverage(r)['oemCancelGateV1']['archiveState'],'missing-carrier')
        self.assertEqual(coverage(r)['windowsAgeGateV1']['archiveState'],'no-writer-windows-view')
        self.assertEqual(coverage(r)['winrtProbeV1']['archiveState'],'missing-carrier')
        self.assertEqual(coverage(r)['queuedHintV1']['archiveState'],'missing-carrier')
        self.assertEqual(coverage(r)['resumeGateV1']['archiveState'],'missing-carrier')
        def completion(**changes):
            base=dict(event='gyro-power-command-completed',ticket=7,request=4,commandSucceeded=False,
                      subscriptionsStopped=True,powerAllowsSensors=True,suspendRequested=False,
                      generation=2,physicalSleepVerified=False)
            return line(**dict(base,**changes))
        failed=completion(resumeGateV1='scope-not-current')
        passed=completion(resumeGateV1='checks-passed',commandSucceeded=True,ticket=8)
        suspend=completion(resumeGateV1='not-resume',request=3)
        queued=line(event='gyro-power-command-queued',ticket=7,request=4,completed=False,wakeSignalled=True)
        for tag,data,state in [('none',queued+suspend,'no-writer-resume-completion'),
                ('foreign',completion(writerPid=21,resumeGateV1='owner-changed'),'no-writer-resume-completion'),
                ('legacy',completion(),'absent'),('valid',failed+passed,'reported'),
                ('old-and-new',completion()+passed,'mixed'),('tail',passed+b'{','partial'),
                ('contradiction',completion(resumeGateV1='checks-passed'),'conflict'),
                ('wrong-command',completion(request=3,resumeGateV1='owner-changed'),'conflict'),
                ('unverified',completion(resumeGateV1='not-evaluated'),'unqualified'),
                ('unknown',completion(resumeGateV1=['private']),'invalid')]:
            actual=check('resume-'+tag,good,events=data)
            self.assertEqual(coverage(actual)['resumeGateV1'],dict(packageString=True,archiveState=state),tag)
        self.assertNotIn('logEvidenceCoverageV1',check('resume-other-build',good,'c',events=failed)['exportComparisonV1'])
        def hint(**changes):
            base=dict(event='windows-sensor-device-change',phase='hint-queued',bindingGeneration=3,
                      powerGeneration=9,wakeSignalled=False,completed=False)
            return line(**dict(base,**changes))
        keyed=hint(queuedHintV1=9)
        for tag,data,state in [('empty',b'','no-writer-queue'),('legacy',hint(),'absent'),
                ('other',hint(writerPid=21,queuedHintV1=1),'no-writer-queue'),('keyed',keyed,'reported'),
                ('mixed',keyed+hint(),'mixed'),('partial',keyed+b'{','partial'),
                ('bad',hint(queuedHintV1=True),'invalid'),('scope',hint(queuedHintV1=4,powerGeneration=0),'invalid'),
                ('wrong-phase',hint(queuedHintV1=2,phase='ignored'),'invalid')]:
            actual=check('queued-'+tag,good,events=data)
            self.assertEqual(coverage(actual)['queuedHintV1'],dict(packageString=True,archiveState=state),tag)
        self.assertNotIn('logEvidenceCoverageV1',check('queue-other-build',good,'c',events=keyed)['exportComparisonV1'])
        def probe(**extra):
            return line(event='gyro-unavailable',family='winrt',reason='no-default-gyrometer',
                        sensorApiFallbackPending=False,**extra)
        detail=dict(generation=2,caught='none',accelPresent=False,hcFallbackPending=False)
        receipt=probe(winrtProbeV1=detail)
        for tag,data,state in [('none',b'','no-writer-probe'),('other',probe(writerPid=21),'no-writer-probe'),
                ('legacy',probe(),'absent'),('current',receipt,'reported'),('mixed',probe()+receipt,'mixed'),
                ('invalid',probe(winrtProbeV1=dict(detail,generation=True)),'invalid'),
                ('tail',receipt+b'{','partial')]:
            result=check('probe-'+tag,good,events=data)
            self.assertEqual(coverage(result)['winrtProbeV1'],dict(packageString=True,archiveState=state),tag)
        self.assertNotIn('logEvidenceCoverageV1',check('probe-other-build',good,'c',events=receipt)['exportComparisonV1'])
        win=dict(schema=1,route='default')
        def windows(value,**extra):
            return line(sourceFamily='winrt',neptuneSelectionV1='other-route',
                        windowsView=dict(win,windowsAgeGateV1=value),**extra)
        accepted=windows(dict(checkedAt=170,accepted=True))
        old=line(sourceFamily='winrt',neptuneSelectionV1='other-route',windowsView=win)
        shared=dict(gyroStatusAdmissionV1=1,gyroHostBindingV1='no-handle',
                    motionTriggerGateV1='action-disabled',motionTriggered=False)
        win_status=windows(None,**shared)
        fields=('gyroStatusAdmissionV1','gyroHostBindingV1','motionTriggerGateV1')
        for tag,data,expected in [('win',win_status,['reported']*3),
                ('unlabeled',line(sourceFamily='',**shared),['reported']*3),
                ('old',old,['absent']*3),('mixed',win_status+line(),['mixed']*3),
                ('foreign',windows(None,writerPid=21,**shared),['no-writer-status']*3),
                ('partial',win_status+b'{',['partial']*3),
                ('invalid',windows(None,gyroStatusAdmissionV1=True,gyroHostBindingV1='handle-and-run',
                                   motionTriggerGateV1='unresolved'),['invalid','conflict','unqualified'])]:
            actual=check('shared-'+tag,data)
            statuses=coverage(actual)
            self.assertEqual([statuses[k]['archiveState'] for k in fields],expected,tag)
            if tag=='win':
                carrier=actual['neptuneStatusIntakeV1']['members'][name]
                self.assertEqual(carrier['exportWriterFieldsV1'],{})
                self.assertEqual(statuses['neptuneSelectionV1']['archiveState'],'no-writer-status')
                for k in fields:
                    ref=carrier['otherExportWriterFieldsV1'][k]['firstByState']['reported']
                    self.assertEqual(ref['rawLineSha256'],hashlib.sha256(win_status).hexdigest())
            if tag=='mixed':
                carrier=actual['neptuneStatusIntakeV1']['members'][name]
                for k in fields:
                    self.assertEqual(carrier['exportWriterFieldsV1'][k]['counts'],{'absent':1})
                    self.assertEqual(carrier['otherExportWriterFieldsV1'][k]['counts'],{'reported':1})
        conflict=line(sourceFamily='winrt',windowsView=win)
        for tag,data,state in [('conflict',conflict,'conflict'),('mixed',accepted+conflict,'mixed')]:
            actual=check('route-'+tag,data)
            self.assertEqual(coverage(actual)['windowsAgeGateV1']['archiveState'],state)
            member=actual['neptuneStatusIntakeV1']['members'][name]
            self.assertEqual(member['exportWriterRouteConflictsV1']['first']['rawLineSha256'],
                             hashlib.sha256(conflict).hexdigest())
            self.assertEqual('windowsReceiptAgesV1' in member,tag=='mixed')
        for tag,data,expected in [('absent',old,'absent'),('null',windows(None),'reported'),
                ('skip-ready',windows(None,processorReady=True),'conflict'),('mixed',old+accepted,'mixed'),
                ('different',windows(None)+accepted,'reported'),('bad',windows(False),'invalid'),
                ('foreign',windows(None,writerPid=21),'no-writer-windows-view'),('tail',accepted+b'{','partial')]:
            actual=check('windows-'+tag,data)
            self.assertEqual(coverage(actual)['windowsAgeGateV1'],dict(packageString=True,archiveState=expected))
        def cancel(**changes):
            base=dict(event='oem-producer-edge',source='neptune-hid',status='cancelled',pid=20,
                      writerProcessCreation100ns=OPERATION['writerProcessCreation100ns'],
                      sourceGeneration=7,sequence=1,ruleEpoch=2,capturedAt=90,
                      reason='source-rule-recording-or-exit-cancel')
            return json.dumps(dict(base,**changes)).encode()+b'\n'
        gated=cancel(oemCancelGateV1='recording-active')
        for tag,data,expected in [('legacy',cancel(),'absent'),('current',gated,'reported'),
                ('multiple',gated+cancel(oemCancelGateV1='exit-requested'),'reported'),
                ('foreign',cancel(pid=21),'no-writer-receipt-cancellation'),('mix',cancel()+gated,'mixed'),
                ('bad',cancel(oemCancelGateV1='exit-requested',ruleEpoch=True),'invalid-context'),
                ('wrong',cancel(oemCancelGateV1='power-range-retired'),'conflict'),
                ('tail',gated+b'{','partial'),('empty',b'','empty-carrier')]:
            actual=check('cancel-'+tag,good,lifecycle=data)
            self.assertEqual(coverage(actual)['oemCancelGateV1'],dict(packageString=True,archiveState=expected))
        source=dict(event='gamepad-physical-source-admission',pid=20,writerProcessCreation100ns=OPERATION['writerProcessCreation100ns'],
                    sourceKind='neptune-hid',sourceMask=0,sourceSlot=-1,generation=12,policy='deck-physical-hid-no-xinput')
        def admission(**changes):
            return json.dumps(dict(source,**changes)).encode()+b'\n'
        read=dict(readSequence=3,sourceTick=100,powerGeneration=2,rawGeneration=1,topology=4,identity=1,
                  motionObserved=True,motionSequence=0)
        present=admission(neptuneSourceReadV1=read)
        off=admission(neptuneSourceReadV1=dict(read,motionObserved=False,motionSequence=None))
        for tag,data,expected in [('old',admission(),'absent'),('both',present+off,'reported'),
                ('mixed',admission()+present,'mixed'),('foreign',admission(pid=21),'no-writer-admission'),
                ('bad',admission(neptuneSourceReadV1=False),'invalid'),('tail',present+b'{','partial'),
                ('bad-slot',admission(sourceSlot=0),'invalid-envelope'),('empty',b'','empty-carrier')]:
            actual=check('source-'+tag,good,lifecycle=data)
            self.assertEqual(coverage(actual)['neptuneSourceReadV1'],dict(packageString=True,archiveState=expected))
        self.assertNotIn('logEvidenceCoverageV1',check('source-mismatch',good,'c',present)['exportComparisonV1'])
        legacy=dict(row)
        del legacy['neptuneSelectionV1']
        old_label=json.dumps(legacy).encode()+b'\n'
        alias=line(event=None,kind='gyro-status-second')
        marked=line(event=None,eventName='gyro-status-second',gyroStatusAdmissionV1=1,ok=False)
        windows_alias=line(event=None,type='gyro-status-second',sourceFamily='winrt',
                           windowsView=dict(schema=1,route='default'))
        data=alias+marked+windows_alias
        aliased=check('status-aliases',data)
        view=aliased['neptuneStatusIntakeV1']
        carrier=view['members'][name]
        self.assertEqual(coverage(aliased)['neptuneSelectionV1']['archiveState'],'partial')
        self.assertEqual(carrier['exportWriterGroups'],[])
        self.assertNotIn('windowsReceiptAgesV1',carrier)
        excluded=carrier['exportWriterAliasesV1']
        self.assertEqual((excluded['rows'],excluded['bytes']),(3,len(data)))
        self.assertEqual(excluded['first']['rawLineSha256'],hashlib.sha256(alias).hexdigest())
        self.assertEqual(view['gyroStatusAdmissionsV1']['coverage']['aliasStatusRows'],3)
        self.assertTrue(view['statusWitnessWithheld'])
        ignored=line(event='unrelated',kind='gyro-status-second')+line(event=None,writerPid=21,type='gyro-status-second')
        self.assertEqual(coverage(check('aliases-foreign',ignored+good))['neptuneSelectionV1']['archiveState'],'reported')
        for tag,data,expected in [
                ('legacy',old_label,'absent'),('label-only',line(),'reported'),
                ('mixed',old_label+good,'mixed'),('partial',good+b'{','partial'),
                ('foreign',foreign,'no-writer-status'),('clock',line(sampleTickMs=True),'unqualified'),
                ('bad',line(neptuneSelectionV1=['private-label']),'invalid'),
                ('conflict',line(neptuneSelectionV1='current'),'conflict'),
                ('missing-receipt',line(neptuneSampleCurrent=True,neptuneSelectionV1='current'),'unqualified')]:
            actual=check('selection-'+tag,data)
            self.assertEqual(coverage(actual)['neptuneSelectionV1'],dict(packageString=True,archiveState=expected))
            self.assertNotIn('private-label',json.dumps(actual))
        def selected(ready=False,values=None,**extra):
            receipt=dict(sequence=1,revision=4,powerGeneration=2,rawGeneration=3,capturedTickMs=170,ageMs=10)
            if values is not None:
                receipt['notReadyAxesV1']=values
            return line(neptuneSampleCurrent=True,neptuneSelectionV1='current',processorReady=ready,
                        neptuneReceiptV1=receipt,**extra)
        six=[1,2,3,4,5,6]
        invalid_route=check('dual-route',selected(False,six,windowsView=win))
        self.assertEqual(coverage(invalid_route)['neptuneSelectionV1']['archiveState'],'conflict')
        group,=invalid_route['neptuneStatusIntakeV1']['members'][name]['exportWriterGroups']
        self.assertEqual(group['selectionState'],'route-conflict')
        self.assertNotIn('processorWitnessV1',group)
        for tag,data,state in [('on',selected(True),'no-eligible-status'),
                ('legacy',selected(),'absent'),('reported',good+selected(True)+selected(False,six),'reported'),
                ('wrong-writer',selected(False,six,writerPid=21),'no-writer-status'),
                ('wrong-branch',selected(True,six),'conflict'),
                ('gate',selected(False,six,neptunePairGateV1='admitted'),'conflict'),
                ('bad-values',selected(False,[True]*6),'invalid'),
                ('mixed',selected()+selected(False,six),'mixed'),
                ('partial',selected(False,six)+b'{','partial')]:
            value=coverage(check('axes-'+tag,data))['notReadyAxesV1']
            self.assertEqual(value,dict(packageString=True,archiveState=state),tag)
        ref=r['neptuneStatusIntakeV1']['members'][name]['exportWriterFieldsV1']['gyroStatusAdmissionV1']['firstByState']['reported']
        self.assertEqual((ref['line'],ref['rawLineSha256']),(2,hashlib.sha256(good).hexdigest()))
        self.assertNotIn('private',json.dumps(r))
        self.assertEqual(coverage(check('mixed',line()+good))['neptunePairGateV1']['archiveState'],'mixed')
        self.assertEqual(coverage(check('partial',good+b'{'))['gyroStatusAdmissionV1']['archiveState'],'partial')
        self.assertEqual(coverage(check('foreign',foreign))['gyroHostBindingV1']['archiveState'],'no-writer-status')
        bad=coverage(check('bad',line(gyroHostBindingV1='handle-and-run',gyroStatusAdmissionV1=True,
                                      neptuneProcessorPathV1=['private'])))
        self.assertEqual([bad[k]['archiveState'] for k in ('gyroHostBindingV1','gyroStatusAdmissionV1',
                         'neptuneProcessorPathV1','neptunePairGateV1')],['conflict','invalid','invalid','absent'])
        self.assertNotIn('logEvidenceCoverageV1',check('mismatch',good,'b')['exportComparisonV1'])

    @staticmethod
    def _router_queue_doc(op):
        q=dict(writerPid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
               schema='ymcc.input-capture-queue-export/2',writerLifetimeKnown=True,
               scope='current-Native-queue-and-drain-batches;not-row-completion-or-file-delivery',
               snapshotTickKnown=True,snapshotTickMs=241,capacityRows=256,queuedRows=0,pendingSignal=False,
               activeDrainBatches=0,drainBatchesStarted=20,rowsTakenByDrains=600,evictionsTakenByDrains=553,
               evictionsSinceLastDrainOrReset=0,drainCounterLimit=2**53-1,drainCounterSaturated=False,
               queueDrainedByExport=False,atomicWithStreamFlushOrFileCopy=False,completeDeliveryProven=False,
               evictionCounterIsLifetimeHistory=False,detachedRowsKnown=False,counterSaturationProtected=False,
               gyroStatusDueV1=1,detachedRows=None)
        doc=dict(exportOperation=op,inputCaptureQueueEvidence=q,schemaVersion=1,files=[],
                 evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
        return doc

    def test_router_gyro_gate_off_ordinal_needs_bound_due(self):
        from route_log_field_returns import intake_receipt
        from steamdeck_field_fixture import capture_queue_snapshot
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        field='gyroLastGateOffOrdinalV1'
        for tag,off,due,valid in [('none',0,0,True),('observed',2,3,True),('limit',2**53-1,2**53-1,True),
                                  ('future',4,3,False),('bool',True,3,False),('unbound',1,None,False)]:
            doc=self._router_queue_doc(op)
            q=doc['inputCaptureQueueEvidence']
            q[field]=off
            if due is None:
                del q['gyroStatusDueV1']
            else:
                q['gyroStatusDueV1']=due
            p=self.make_zip('gyro-off-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(doc))])
            gates=intake_receipt(p)['detailGatesV1']
            with zipfile.ZipFile(p) as z:
                writer=(op['writerPid'],op['writerProcessCreation100ns'])
                if valid:
                    self.assertEqual(gates[field],off)
                    self.assertEqual(capture_queue_snapshot(z,writer,op)[field],off)
                else:
                    self.assertNotIn(field,gates)
                    with self.assertRaises(ValueError):
                        capture_queue_snapshot(z,writer,op)

    def test_router_gyro_start_completion_does_not_prove_current_power(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion.log'
        base=dict(event='gyro-power-start-current',writerPid=37,writerEnvelopeSchema=1,
                  writerProcessCreation100ns=op['writerProcessCreation100ns'],powerGeneration=9,
                  commandCompleted=True,publicPowerCurrent=True,suspendRequested=False,
                  physicalSleepVerified=False,notificationSequence=2**53+1,suspendSerial=3)
        def start(**kw):
            return dict(base,**dict(dict(producerPowerGeneration=9,observedPowerGeneration=9),**kw))
        rows=[start(),start(publicPowerCurrent=False,suspendRequested=True),start(producerPowerGeneration=8),
              start(observedPowerGeneration=8),base,start(producerPowerGeneration=0),
              start(producerPowerGeneration=0,publicPowerCurrent=False,suspendRequested=True,
                    suspendSerial=0,notificationSequence=0,commandCompleted=False),
              start(producerPowerGeneration=True),start(physicalSleepVerified=True),
              dict(base,event='gyro-power-start-deferred',reason='previous-reader-resources-not-retired'),
              dict(base,event='gyro-power-start-deferred',reason='private-reason'),
              start(publicPowerCurrent=None,producerPowerGeneration=True)]
        raw=[json.dumps(r).encode()+b'\n' for r in rows]
        archive=self.make_zip('start-admission',[(EXPORT_MANIFEST_NAME,manifest),
            ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name,b''.join(raw))])
        view=intake_receipt(archive,neptune_status=True)['neptuneStatusIntakeV1']['members'][name]['sensorPowerStagesV1']
        groups={g['first']['line']:g for g in view['groups']}
        self.assertNotIn('private',json.dumps(view))
        self.assertEqual(sum(g['bytes'] for g in groups.values()),sum(map(len,raw)))
        self.assertEqual([groups[i]['startPowerScopeV1'] for i in range(1,8)],
            ['same-generation','same-generation','different-generation','envelope-conflict',
             'unreported','producer-conflict','no-submitted-scope'])
        self.assertEqual(groups[2]['outcome'],'start-completed')
        self.assertIs(groups[2]['publicPowerCurrent'],False)
        self.assertIs(groups[2]['suspendRequested'],True)
        self.assertEqual(groups[3]['first']['notificationSequence'],2**53+1)
        self.assertNotIn('producerPowerGeneration',groups[5]['first'])
        self.assertEqual(groups[7]['outcome'],'start-not-completed')
        self.assertEqual([groups[i]['outcome'] for i in range(8,12)],
                         ['unknown','unknown','previous-reader-resources-not-retired','unknown'])

    def test_router_mouse_wall_ties_do_not_prove_cache(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        def line(seq,**extra):
            row=dict(event='mouse-mode-context',pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                     sequence=seq,powerGeneration=8,backendReadbackFresh=True,backendObservedAt=5000,observedAt=5000)
            return json.dumps(dict(row,**extra)).encode()+b'\r\n'
        def make(tag,raw):
            return self.make_zip('mouse-wall-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name,raw)])
        rows=[line(1),line(2),line(3),line(4,backendObservedAt=4999),line(5),line(6,powerGeneration=9),
              line(7),line(9),line(10,backendReadbackFresh=False),line(11),line(12,backendObservedAt=True),
              line(13),line(14,observedAt=4999),line(15),line(16,pid=38),line(17),b'{}\n',line(18)]
        archive=make('new',b''.join(rows))
        v=intake_receipt(archive,previous=make('old',rows[0]),mouse_evidence=True)
        member=v['mouseModeIntakeV1']['members'][name]
        clock=member['wallClockV1']
        # Sequence 8 is deliberately missing; exclude the foreign writer
        # and the unrelated physical line, not the invalid-clock row.
        self.assertEqual(sum(g['rows'] for g in clock['groups']),len(rows)-2)
        self.assertEqual({g['wallOrder'] for g in clock['groups']},{'tied','backend-later','backend-earlier','invalid'})
        pairs={g['backendStamp']:g for g in clock['adjacentFresh']}
        self.assertEqual({k:g['pairs'] for k,g in pairs.items()},{'tied':1,'advanced':1,'regressed':1})
        tie=pairs['tied']['first']
        self.assertEqual((tie['previous']['line'],tie['current']['line']),(2,3))
        self.assertEqual(tie['current']['rawLineSha256'],hashlib.sha256(rows[2]).hexdigest())
        self.assertFalse(any(g['freshness']=='reported-cached-window-sample' for g in member['groups']))

    def test_router_mouse_encoding_keeps_lane_and_producer_guards_distinct(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name,detail='native-lifecycle.log','native-detail.log'
        def line(**changes):
            row=dict(event='mouse-mode-context',pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                     provider='ymcc',backend='ymcc',backendReadbackFresh=False,verification='backend-state',
                     backendObservedAt=2,observedAt=3,sequence=4,stateKnown=True,ok=True,on=False,
                     requestedOn=False,controlAllowed=True)
            return json.dumps(dict(row,**changes)).encode()+b'\r\n'
        def cache(**changes):
            return line(cachedWindowSample=True,foregroundImage='private-image',foregroundPid=20,
                        foregroundWindow='90',foregroundCreated='44',**changes)
        compact=line(mouseBackendDefaultsV1=1,mouseEmptyForegroundV1=1)
        rows=[compact,line(mouseBackendDefaultsV1=True),line(mouseBackendDefaultsV1=1,mappingVerified=False),
              line(mouseEmptyForegroundV1=1,foregroundImage='private-inline'),cache(pending=False)]
        samples=[cache(pending=False),cache(),cache(pending=True),cache(pending=False,superseded=0),
                 cache(pending=False,mouseBackendDefaultsV1=1),line(backendReadbackFresh=True,mouseEmptyForegroundV1=1)]
        archive=self.make_zip('mouse-encoding',[(EXPORT_MANIFEST_NAME,manifest),
             ('log-export-availability.json',json.dumps(dict(exportOperation=op))),
             (name,b''.join(rows)),(detail,b''.join(samples))])
        view=intake_receipt(archive,mouse_evidence=True)['mouseModeIntakeV1']
        self.assertNotIn('private',json.dumps(view))
        groups={g['encodingV1']['laneObservation']:g for m in view['members'].values() for g in m['groups']}
        self.assertEqual(set(groups),{'cache-in-detail','cached-in-resident','fresh-in-detail','undetermined'})
        for g in groups.values():
            for axis in ('backendDefaults','emptyForeground','cacheShape'):
                for k in ('bytes','rows'):
                    self.assertEqual(sum(v[k] for v in g['encodingV1'][axis].values()),g[k])
        packed=groups['undetermined']['encodingV1']
        self.assertEqual(packed['backendDefaults']['invalid-marker']['first']['line'],2)
        self.assertEqual(packed['backendDefaults']['conflicting-inline-fields']['first']['line'],3)
        self.assertEqual(packed['emptyForeground']['conflicting-inline-fields']['first']['line'],4)
        self.assertEqual(packed['emptyForeground']['restored']['first']['rawLineSha256'],hashlib.sha256(compact).hexdigest())
        cached=groups['cache-in-detail']['encodingV1']
        self.assertEqual({k:v['rows'] for k,v in cached['cacheShape'].items()},
                         {'eligible-shape':1,'pending-unreported':1,'producer-conflict':3})
        self.assertEqual(cached['backendDefaults']['invalid-context']['first']['line'],5)
        self.assertIn('invalid-context',groups['fresh-in-detail']['encodingV1']['emptyForeground'])

    def test_router_mouse_isolation_snapshot_not_backend_or_delivery(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        def line(**extra):
            row=dict(event='mouse-mode-context',pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                     backendReadbackFresh=False,foregroundImage='private-image',requestedOn=True,on=True)
            return json.dumps(dict(row,**extra)).encode()+b'\n'
        def request(value,**extra):
            return line(desktopIsolationTrialSupported=True,desktopIsolationRequestInput=value,**extra)
        rows=[request(v) for v in (-3,-2,-1,0,1,2,None,True,99)]
        rows.extend([line(),line(desktopIsolationTrialSupported=False),line(desktopIsolationTrialSupported=True),
                     request(None,desktopIsolationRequestPower=1),request(-1,desktopIsolationReconnectFlags=2,
                     desktopIsolationVisibilityStarted=True,desktopIsolationRequestPower=True,
                     desktopIsolationRefreshTick='private-value'),line(desktopIsolationRequestInput=2)])
        archive=self.make_zip('mouse-isolation',[(EXPORT_MANIFEST_NAME,manifest),
            ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name,b''.join(rows))])
        m=intake_receipt(archive,mouse_evidence=True)['mouseModeIntakeV1']['members'][name]
        group,=m['groups']
        self.assertEqual(group['readback'],'no-fresh-readback')
        self.assertNotIn('pendingRequestV1',group)
        self.assertNotIn('private',json.dumps(m))
        obs=group['isolationInputsV1']
        self.assertEqual(set(obs),{'yielding','stopping','retired','waiting','fresh','output-claimed','no-request',
                                  'invalid','unknown-value','unreported','unsupported','missing-input','conflict','unqualified'})
        self.assertEqual(sum(g['bytes'] for g in obs.values()),sum(map(len,rows)))
        self.assertEqual(obs['retired']['rows'],2)
        ref=obs['retired']['last']
        self.assertEqual(ref['ReconnectFlags'],2)
        self.assertTrue(ref['VisibilityStarted'])
        self.assertNotIn('RequestPower',ref)
        self.assertEqual(ref['rawLineSha256'],hashlib.sha256(rows[13]).hexdigest())

    def test_router_mouse_observer_coverage_needs_build_writer_and_observed_request(self):
        from route_log_field_returns import intake_against_exports,_LOG_EVIDENCE_LITERALS
        from sleep_field_retry_audit_test import availability,OPERATION,disk_metadata
        from sleep_field_retry_audit import NATIVE_BUILD_PREFIX
        key='desktopIsolationSequenceV1'
        refs={'ref':dict(expectedNativeSha256='a'*64,expectedCompiledMarker=NATIVE_BUILD_PREFIX+'a'*64,
            packageSha256='b'*64,logEvidenceStringsV1=dict(present={k.removesuffix('='):True for k in _LOG_EVIDENCE_LITERALS}))}
        guide=dict(event='mouse-mode-context',field='desktopMousePendingRequestV1',
                   observerSequenceField=key,observerPowerField='desktopIsolationRequestPower',
                   observerMatchProvesDelivery=False)
        def read(tag,data,marker='a',contract=guide,detail=None):
            k,doc=availability(compiledMarker=NATIVE_BUILD_PREFIX+marker*64)
            manifest='processId=20\nappVersion=0.0.55\n'+disk_metadata('a'*64)+'exportOperation='+json.dumps(OPERATION)+'\n'
            files=[(EXPORT_MANIFEST_NAME,manifest),(k,json.dumps(doc)),
                   ('AI-READING-GUIDE.json',json.dumps(dict(desktopMousePendingRequest=contract)))]
            if data is not None:files.append(('native-lifecycle.log',data))
            if detail is not None:files.append(('native-detail.log',detail))
            path=self.make_zip('mouse-build-'+tag,files)
            with patch('route_log_field_returns._verified_deliveries',return_value=(refs,{},{})):
                return intake_against_exports(path,quick_exports=[('ref',self.directory)],mouse_evidence=True)
        def line(**extra):
            row=dict(event='mouse-mode-context',pid=20,writerProcessCreation100ns=OPERATION['writerProcessCreation100ns'],
                     provider='ymcc',backend='ymcc',ok=True,on=False,stateKnown=False,
                     reason='desktop_exclusive_input_pending',desktopInputPending=True,
                     desktopMousePendingRequestV1=dict(stage='waiting',requestSequence=5,requestPowerGeneration=7),
                     desktopIsolationTrialSupported=True,desktopIsolationRequestInput=0,desktopIsolationRequestPower=7)
            return json.dumps(dict(row,**extra)).encode()+b'\n'
        same=line(desktopIsolationSequenceV1=5)
        null=json.loads(line())
        del null['desktopIsolationRequestPower']
        null=json.dumps(dict(null,desktopIsolationRequestInput=None)).encode()+b'\n'
        for tag,data,expected in [('missing',None,'missing-carrier'),('old',line(),'absent'),
                ('foreign',line(pid=21,desktopIsolationSequenceV1=5),'no-eligible-observer'),
                ('null',null,'no-eligible-observer'),('ok',null+same,'reported'),
                ('different',line(desktopIsolationSequenceV1=4),'reported'),
                ('bad',line(desktopIsolationSequenceV1=True),'invalid'),
                ('partial',same+b'{','partial'),('mixed',same+line(),'mixed')]:
            result=read(tag,data)
            self.assertEqual(result['eventGuideV1']['sections']['mouseObserver'],'recognized')
            fields=result['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields']
            self.assertEqual(fields[key],dict(packageString=True,archiveState=expected),tag)
        bad=read('wrong-lane',null,contract=dict(guide,observerMatchProvesDelivery=0),detail=same)
        self.assertEqual(bad['eventGuideV1']['sections']['mouseObserver'],'incompatible')
        self.assertEqual(bad['exportComparisonV1']['logEvidenceCoverageV1']['ref']['fields'][key]['archiveState'],'conflict')
        self.assertNotIn('logEvidenceCoverageV1',read('other-build',same,'c')['exportComparisonV1'])

    def test_router_mouse_waiting_keys_across_prefix_and_rotations(self):
        from route_log_field_returns import intake_receipt, _MouseWaitingKeys
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        def line(seq,request,power=4,**extra):
            row=dict(event='mouse-mode-context',pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                     mode='auto',powerGeneration=power,sequence=seq,requestedOn=True,on=False,ok=True,
                     provider='ymcc',backend='ymcc',stateKnown=False,desktopInputPending=True,
                     reason='desktop_exclusive_input_pending',desktopMousePendingRequestV1=dict(
                         stage='waiting',requestPowerGeneration=power,requestSequence=request))
            return json.dumps(dict(row,**extra)).encode()+b'\n'
        def make(tag,entries):
            return self.make_zip('waiting-keys-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*entries])
        prefix=line(1,1)+line(2,2)
        previous=make('old',[(name,prefix)])
        def read(tag,active,rotation):
            path=make(tag,[(name,active),(name+'.1',rotation)])
            return intake_receipt(path,previous=previous,mouse_evidence=True)['mouseModeIntakeV1']['autoWaitingKeysV1']
        current=line(4,2)+line(5,2,5)+line(6,7,pid=38)+line(7,4,mode='on')+line(8,5,
            desktopMousePendingRequestV1=dict(stage='waiting',requestPowerGeneration=9,requestSequence=5))
        view=read('split',current,prefix+line(3,2))
        self.assertEqual(view['distinctRequestKeys'],3)
        self.assertEqual(view['keysByRegion'],{'both':1,'matched-prefix':1,'outside-prefix':1})
        self.assertEqual(view['excludedPhysicalRows'],{'different-request-power':1})
        example=view['examples'][0]
        self.assertEqual((example['rows'],example['stages']),(3,{'waiting':3}))
        self.assertEqual(example['first']['member'],name)
        self.assertEqual(example['last']['member'],name+'.1')
        self.assertEqual(example['last']['rawLineSha256'],hashlib.sha256(line(3,2)).hexdigest())
        self.assertEqual(read('conflict',line(1,3),prefix)['state'],'conflicting-publication')
        idle=json.loads(line(1,1))
        del idle['desktopMousePendingRequestV1']
        idle.update(desktopInputPending=False,reason='idle')
        other=json.dumps(idle).encode()+b'\n'
        for tag,a,b in [('idle-first',other,prefix),('idle-last',prefix,other),
                        ('clock',line(1,1,time='22:00:01'),line(1,1,time='22:00:02')),
                        ('mode',line(1,1,mode='on'),prefix)]:
            conflict=read(tag,a,b)
            self.assertEqual(conflict['state'],'conflicting-publication')
            self.assertNotIn('distinctRequestKeys',conflict)
            self.assertNotIn('22:00:',json.dumps(conflict))
        copy=json.dumps(json.loads(line(1,1)),sort_keys=True).encode()+b'\r\n'
        self.assertEqual(read('equivalent',copy+line(1,3,pid=38),prefix)['distinctRequestKeys'],2)
        self.assertEqual(read('tail',current+b'{',prefix),{'state':'partial'})
        index=_MouseWaitingKeys(limit=1)
        for i in (1,2):
            row=json.loads(line(i,i))
            index.observe(row,dict(sequence=i,requestSequence=i,requestPowerGeneration=4),'outside-prefix','waiting')
        self.assertEqual(index.summary('reviewed'),dict(state='index-limit',limit=1))

    def test_router_mouse_pending_observer_key_is_not_policy_sequence(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        stamp=dict(stage='waiting',requestSequence=2**53+1,requestPowerGeneration=4)
        base=dict(event='mouse-mode-context',pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                  provider='ymcc',backend='ymcc',ok=True,on=False,stateKnown=False,
                  reason='desktop_exclusive_input_pending',desktopInputPending=True,
                  sequence=2**53+1,desktopMousePendingRequestV1=stamp,desktopIsolationTrialSupported=True)
        def row(**changes):
            return dict(base,**dict(dict(desktopIsolationRequestInput=0,desktopIsolationRequestPower=4,
                                         desktopIsolationSequenceV1=2**53+1),**changes))
        rows=[row(),row(desktopIsolationSequenceV1=7),row(desktopIsolationRequestPower=5),
              row(desktopIsolationSequenceV1=True),row(desktopIsolationRequestInput=-1),
              dict(base,desktopIsolationRequestInput=None),dict(base,desktopIsolationRequestInput=0,desktopIsolationRequestPower=4),
              row(desktopIsolationRequestInput=None),row(writerProcessCreation100ns=None)]
        raw=[json.dumps(r).encode()+b'\n' for r in rows]
        path=self.make_zip('mouse-observer',[(EXPORT_MANIFEST_NAME,manifest),
            ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name,b''.join(raw))])
        m=intake_receipt(path,mouse_evidence=True)['mouseModeIntakeV1']['members'][name]
        groups={g['reportedWriter']:g['pendingRequestV1'] for g in m['groups']}
        states=groups['export-writer']['waiting']['not-applicable']['observerComparisonV1']
        self.assertEqual({k:v['rows'] for k,v in states.items()},{'same-key':2,'different-sequence':1,
            'different-power':1,'invalid':1,'no-observed-request':1,'unreported':1,'unqualified':1})
        ref=states['different-sequence']['first']
        self.assertEqual((ref['observerSequence'],ref['requestSequence']),(7,2**53+1))
        self.assertEqual(ref['rawLineSha256'],hashlib.sha256(raw[1]).hexdigest())
        self.assertNotIn('same-key',json.dumps(groups['writer-unresolved']))

    def test_router_mouse_pending_identity_is_same_row_and_resident_only(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        def line(**extra):
            base=dict(event='mouse-mode-context',pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                      reason='desktop_exclusive_input_pending',desktopInputPending=True,provider='ymcc',
                      backend='ymcc',ok=True,on=False,stateKnown=False,controlAllowed=True,requestedOn=True,
                      backendReadbackFresh=True,backendObservedAt=88,sequence=900,desktopIsolationRequestPower=800)
            return json.dumps(dict(base,**extra)).encode()+b'\r\n'
        stamp=dict(stage='waiting',requestSequence=7,requestPowerGeneration=4)
        wait=line(desktopMousePendingRequestV1=stamp)
        detached=line(desktopMouseNoRequestStageV1='request-context-changed')
        rows=[wait,detached,line(),line(desktopMousePendingRequestV1=dict(stamp,requestSequence=True)),
              line(desktopMouseNoRequestStageV1='private-cause'),line(desktopMousePendingRequestV1=stamp,
              desktopMouseNoRequestStageV1='waiting'),line(desktopMousePendingRequestV1=dict(stamp,requestSequence=8)),
              line(desktopMousePendingRequestV1=stamp,pid=38)]
        path=self.make_zip('mouse-pending',[(EXPORT_MANIFEST_NAME,manifest),
             ('log-export-availability.json',json.dumps(dict(exportOperation=op))),
             (name,b''.join(rows)+wait[:-2]),('native-detail.log',wait)])
        view=intake_receipt(path,mouse_evidence=True)['mouseModeIntakeV1']
        self.assertEqual(view['lanes']['resident'],'partial')
        self.assertNotIn('private-cause',json.dumps(view))
        self.assertNotIn('pendingRequestV1',view['members']['native-detail.log']['groups'][0])
        groups={g['reportedWriter']:g for g in view['members'][name]['groups']}
        pending=groups['export-writer']['pendingRequestV1']
        waiting=pending['waiting']['not-applicable']
        self.assertEqual((waiting['rows'],waiting['first']['requestSequence'],waiting['last']['requestSequence']),(2,7,8))
        self.assertEqual(waiting['first']['requestPowerGeneration'],4)
        self.assertEqual(waiting['last']['rawLineSha256'],hashlib.sha256(rows[6]).hexdigest())
        self.assertEqual(pending['invalid-request-identity']['not-applicable']['rows'],3)
        self.assertNotIn('requestSequence',pending['no-request-attached']['request-context-changed']['first'])
        self.assertNotIn('requestPowerGeneration',pending['request-identity-unreported']['not-applicable']['first'])
        self.assertEqual(sum(b['bytes'] for v in pending.values() for b in v.values()),sum(map(len,rows[:-1])))

    def test_router_mouse_append_receipt_is_not_a_delivery_verdict(self):
        from route_log_field_returns import intake_receipt
        from log_lane_audit_selftest import AuditTests
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        birth=op['writerProcessCreation100ns']
        def read(tag,receipt):
            raw=json.dumps(dict(exportOperation=op,nativeLogFailureEvidence=receipt)).encode()
            path=self.make_zip('mouse-append-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',raw)])
            result=intake_receipt(path,mouse_evidence=True)['mouseModeIntakeV1']['nativeAppendV1']
            self.assertEqual(result['availabilitySha256'],hashlib.sha256(raw).hexdigest())
            self.assertNotIn('private-marker',json.dumps(result))
            self.assertNotIn('observedFailures',json.dumps(result))
            return result
        failure=AuditTests.native_append_receipt()
        failure['writerProcessCreation100ns']=birth
        self.assertFalse(read('zero',failure)['anyNativeFailureObserved'])
        rows=failure['stats']['buckets']
        for i,event in enumerate(('mouse-mode-shortcut-submit','mouse-mode-context','private-marker'),3):
            rows[i].update(observedFailures=50,firstEventKnown=True,firstEvent=event)
        result=read('exact',failure)
        self.assertTrue(result['anyNativeFailureObserved'])
        self.assertEqual([v['sourceIndex'] for v in result['shortcut']['witnesses']],[3])
        self.assertEqual([v['sourceIndex'] for v in result['contextAndRelease']['witnesses']],[4])
        for tag,change in [('other',dict(writerPid=38)),('birth',dict(writerProcessCreation100ns='99')),
                           ('padded',dict(writerProcessCreation100ns='0'+birth))]:
            result=read(tag,dict(failure,**change))
            self.assertNotIn('anyNativeFailureObserved',result)
            self.assertEqual(result['shortcut']['witnesses'],[])
        rows[3]['firstEventTruncated']=True
        rows[4]['firstEventAsciiSanitized']=True
        result=read('masked',failure)
        self.assertTrue(result['anyNativeFailureObserved'])
        for k in ('shortcut','contextAndRelease'):
            self.assertEqual(result[k]['state'],'no-matching-first-failure-witness')
        rows.append(rows[3])
        self.assertNotIn('anyNativeFailureObserved',read('overflow',failure))
        self.assertNotIn('anyNativeFailureObserved',read('null',None))

    def test_router_mouse_shortcut_manifest_is_not_execution(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        shortcut='mouseShortcutLifecycleEvidenceVersion'
        blocked='mouseLegacyRouteBlockedEvidenceVersion'
        def read(tag,extra,rows):
            path=self.make_zip('mouse-command-'+tag,[(EXPORT_MANIFEST_NAME,manifest+b'\n'+extra.encode()),
                 ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name,b''.join(rows))])
            return intake_receipt(path,mouse_evidence=True)['mouseModeIntakeV1']
        def line(event,**fields):
            row=dict(event='mouse-mode-'+event,pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],schemaVersion=1)
            return json.dumps(dict(row,**fields)).encode()+b'\r\n'
        declaration=shortcut+'=1\n'
        empty=read('empty',declaration,[])
        self.assertEqual(empty['manifestDeclarationsV1'][shortcut]['state'],'declared')
        self.assertEqual(empty['manifestDeclarationsV1'][blocked]['state'],'not-declared')
        self.assertNotIn('commandStagesV1',empty['members'][name])
        rows=[line('shortcut-submit',route='configured-rule',shortcutAttempt=4,submitTickMs=20,queueAccepted=True),
              line('shortcut-cancel',shortcutAttempt=4,cancelTickMs=21,reason='queued-power-generation-retired'),
              line('cycle-result',schemaVersion=2,source='controller-shortcut-handler',shortcutAttempt=5,admitted=True,
                   modeBefore='auto',requestedMode='on',requestedRevision=7,processedRevision=6,snapshotPublicationRevision=0),
              line('cycle-result',source='mouse-toggle-ipc',admitted=False),
              line('legacy-hold-reset',startTickMs=10,resetTickMs=13,thresholdMs=15,reason='chord-not-sampled'),
              line('legacy-route-blocked',observedTickMs=41,reason='default-slot-unknown'),
              line('shortcut-submit',route='private-note',shortcutAttempt=True,submitTickMs=20,queueAccepted=True),
              line('shortcut-submit',route='legacy-default-hold',shortcutAttempt=6,submitTickMs=42,queueAccepted=False,pid=38)]
        result=read('commands',declaration*2+blocked+'=private-note\n',rows)
        self.assertNotIn('private-note',json.dumps(result))
        self.assertEqual(result['manifestDeclarationsV1'][shortcut]['state'],'ambiguous-field')
        self.assertEqual(result['manifestDeclarationsV1'][blocked]['state'],'unrecognized-version')
        groups={g['first']['line']:g for g in result['members'][name]['commandStagesV1']}
        self.assertEqual(sum(g['bytes'] for g in groups.values()),sum(map(len,rows)))
        self.assertEqual(groups[1]['outcome'],'queue-accepted')
        self.assertEqual(groups[2]['outcome'],'queued-power-generation-retired')
        self.assertEqual(groups[3]['first']['revisionEvidence']['state'],'processing-had-not-reached-requested-revision')
        self.assertEqual(groups[4]['state'],'non-shortcut-source')
        self.assertEqual(groups[5]['state'],'reset-before-threshold')
        self.assertEqual(groups[6]['outcome'],'default-slot-unknown')
        self.assertEqual(groups[7]['state'],'invalid-required-fields')
        self.assertEqual(groups[8]['reportedWriter'],'other-writer')
        self.assertEqual(groups[8]['first']['rawLineSha256'],hashlib.sha256(rows[-1]).hexdigest())

    def test_router_mouse_exit_and_virtual_handoff_are_separate_physical_receipts(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        native,detail,virtual='native-lifecycle.log','native-detail.log','virtual-gamepad.log'
        def make(tag,entries):
            return self.make_zip('mouse-handoff-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*entries])
        def line(**changes):
            row=dict(event='desktop-mouse-virtual-handoff',action='backends-stopped',owner=5,replayed=0,
                     busBlocking=False,pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'])
            return json.dumps(dict(row,**changes)).encode()+b'\n'
        def domain(**changes):
            return line(**dict(dict(writerEnvelopeSchema=1,writerPid=37),**changes))
        stop=domain()
        deferred=json.loads(stop)
        del deferred['replayed']
        deferred.update(action='virtual-work-deferred',reason='private-text')
        rows=[stop,domain(replayed=2),domain(writerPid=38),line(),domain(owner=7),domain(replayed=True),
              domain(busBlocking=0),json.dumps(deferred).encode()+b'\n']
        old=make('old',[(virtual,stop)])
        path=make('new',[(native,line(event='mouse-mode-exit-release',ok=False)),(detail,line()),
                         (virtual+'.1',b''.join(rows)+b'{')])
        r=intake_receipt(path,previous=old,mouse_evidence=True,menu_evidence=True)
        view=r['mouseModeIntakeV1']
        self.assertNotIn('private-text',json.dumps(view))
        self.assertEqual(view['lanes']['virtual-events'],'partial')
        self.assertEqual(r['menuEvidenceV1']['state'],'reviewed')
        members=view['members']
        self.assertEqual(members[native]['lifecycleV1'][0]['outcome'],'reported-not-ok')
        self.assertEqual(members[detail]['lifecycleV1'][0]['reportedWriter'],'export-writer')
        groups={g['first']['line']:g for g in members[virtual+'.1']['lifecycleV1']}
        self.assertEqual(sum(g['bytes'] for g in groups.values()),sum(map(len,rows)))
        self.assertEqual(groups[1]['region'],'matched-prefix')
        self.assertEqual(groups[2]['outcome'],'stopped-work-requeued')
        self.assertEqual(groups[2]['first']['replayed'],2)
        self.assertEqual(groups[3]['reportedWriter'],'other-writer')
        self.assertEqual(groups[4]['reportedWriter'],'writer-unresolved')
        self.assertEqual(groups[5]['rows'],3)
        self.assertEqual(groups[8]['outcome'],'virtual-work-deferred')
        self.assertEqual(groups[8]['first']['rawLineSha256'],hashlib.sha256(rows[-1]).hexdigest())
        self.assertEqual(view['stopCopiesV1']['state'],'partial')
        def compare(tag,entries):
            return intake_receipt(make('copies-'+tag,entries),mouse_evidence=True)['mouseModeIntakeV1']['stopCopiesV1']
        def receipt(owner,virtual=False,**changes):
            args=dict(owner=owner,powerGeneration=9)
            args.update(changes)
            return (domain if virtual else line)(**args)
        detail_rows=[receipt(i) for i in range(5,38,4)]
        virtual_rows=[receipt(5,True),receipt(9,True,powerGeneration=10),receipt(13,True,replayed=1),
                      receipt(17,True,pid=38),receipt(21,True,powerGeneration=True),receipt(25,True),
                      receipt(29,True,writerPid=38),receipt(33,True,writerProcessCreation100ns='99'),
                      receipt(37,True,replayed=True),receipt(41,True),receipt(0,True)]
        result=compare('cross',[(detail,b''.join(detail_rows)),(detail+'.1',receipt(25)),
            (virtual+'.1',b''.join(virtual_rows)),(virtual,json.dumps(deferred).encode()+b'\n')])
        self.assertEqual(result['unkeyedRows'],1)
        self.assertEqual({k:g['owners'] for k,g in result['groups'].items()},
            {'same-reported-fields':1,'different-power':1,'different-replay-count':1,
             'invalid-receipt':2,'unverified-power':1,'ambiguous-copies':1,'detail-only':2,'virtual-only':1})
        first=result['groups']['same-reported-fields']['first']
        self.assertEqual(first['virtual']['member'],virtual+'.1')
        self.assertEqual(first['detail']['rawLineSha256'],hashlib.sha256(detail_rows[0]).hexdigest())
        self.assertEqual(compare('missing',[(detail,line())])['state'],'missing-carrier')
        self.assertEqual(compare('limit',[(detail,b''.join(receipt(4*i+1) for i in range(513))),
                                          (virtual,stop)])['state'],'index-limit')

    def test_router_mouse_evidence_separates_cache_policy_and_writer(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        detail='native-detail.log'
        def make(tag,entries):
            return self.make_zip('mouse-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*entries])
        def line(**changes):
            row=dict(event='mouse-mode-context',pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                     mode='auto',scene='ymcc',policyReason='ymcc_foreground_paused',provider='ymcc',
                     requestedOn=False,on=False,ok=True,stateKnown=True,controlAllowed=True,
                     backendReadbackFresh=True,verification='backend-state',observedAt=90,backendObservedAt=88,
                     sequence=1,foregroundImage='private-image',foregroundPid=1,foregroundCreated='2',foregroundWindow='3')
            return json.dumps(dict(row,**changes)).encode()+b'\r\n'
        old=line()
        rows=[old,line(sequence=2),line(sequence=3),line(mode='off',scene='off',policyReason='manual_off'),
              line(pid=38,writerPid=37),line(writerProcessCreation100ns='99'),line(cachedWindowSample=True),
              line(provider='private-provider',policyReason='private-policy'),line(event=None,kind='mouse-mode-context')]
        cache=line(cachedWindowSample=True,backendReadbackFresh=False)
        archive=make('now',[(name+'.1',b''.join(rows)),(detail,cache+b'{')])
        prior=make('old',[(name,old)])
        plain=intake_receipt(archive,previous=prior,menu_evidence=True,neptune_status=True)
        self.assertNotIn('mouseModeIntakeV1',plain)
        actual=intake_receipt(archive,previous=prior,menu_evidence=True,neptune_status=True,mouse_evidence=True)
        for key in ('menuEvidenceV1','neptuneSourceIntakeV1'):
            self.assertEqual(plain[key],actual[key])
        view=actual['mouseModeIntakeV1']
        self.assertNotIn('private',json.dumps(view))
        self.assertEqual(view['lanes'],{'resident':'reviewed','detail':'partial','virtual-events':'missing-carrier'})
        self.assertEqual(view['members'][detail]['groups'][0]['freshness'],'reported-cached-window-sample')
        groups={g['first']['line']:g for g in view['members'][name+'.1']['groups']}
        self.assertEqual(sum(g['bytes'] for g in groups.values()),sum(map(len,rows[:-1])))
        self.assertEqual(groups[1]['region'],'matched-prefix')
        self.assertEqual(groups[2]['region'],'outside-prefix')
        self.assertEqual(groups[2]['last']['rawLineSha256'],hashlib.sha256(rows[2]).hexdigest())
        self.assertEqual(groups[2]['disposition'],'ymcc-foreground-pause-with-mode-retained')
        self.assertEqual(groups[4]['disposition'],'manual-off-with-fresh-off')
        self.assertEqual(groups[5]['reportedWriter'],'other-writer')
        self.assertEqual(groups[6]['reportedWriter'],'same-pid-other-birth')
        self.assertEqual(groups[7]['readback'],'conflicting-cache-marker')
        self.assertEqual(intake_receipt(prior,mouse_evidence=True)['mouseModeIntakeV1']['lanes']['detail'],'missing-carrier')

    def test_router_gyro_resume_guide_requires_original_order_and_limits(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        guide=dict(file='gyro-motion.log',event='gyro-power-command-completed',resumeRequest=4,
            beforeCall=['scope-not-current','owner-changed','stop-requested','retry-superseded'],
            afterCall=['public-power-retired','repair-power-retired','owner-changed-after-call','suspended-after-call'],
            exceptions=['standard-exception','unknown-exception'],passed='checks-passed',suspend='not-resume',
            missingMeans='unknown',sampleFreshnessProven=False,physicalSleepProven=False)
        for i,mutation in enumerate(({},dict(resumeRequest=4.0),dict(physicalSleepProven=0),
                dict(sampleFreshnessProven=True),dict(beforeCall=guide['beforeCall'][::-1]),
                dict(afterCall=['private']),dict(suspend='checks-passed'))):
            doc=json.dumps(dict(resumeGateV1=dict(guide,**mutation)))
            path=self.make_zip('resume-guide-'+str(i),[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),('AI-READING-GUIDE.json',doc)])
            meta=intake_receipt(path,neptune_status=True)['neptuneGuideV1']
            self.assertEqual(meta['resumeGateContractV1'],'incompatible' if mutation else 'recognized')
            self.assertNotIn('private',json.dumps(meta))

    def test_router_gyro_ticket_evidence_requires_writer_request_and_power(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion.log'
        def stage(ticket,done=False,**changes):
            row=dict(writerPid=37,writerEnvelopeSchema=1,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                     ticket=ticket,request=4,powerGeneration=8)
            if done:
                row.update(event='gyro-power-command-completed',commandSucceeded=False,subscriptionsStopped=True,
                           generation=6,powerAllowsSensors=True,suspendRequested=False,physicalSleepVerified=False)
            else:
                row.update(event='gyro-power-command-queued',completed=False,wakeSignalled=True)
            return json.dumps(dict(row,**changes)).encode()+b'\r\n'
        def make(tag,rows,old=b''):
            return self.make_zip('gyro-ticket-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),
                (name,b''.join(rows)),(name+'.1',old)])
        def index(m):
            return m['sensorPowerStagesV1']['ticketEvidenceV1']
        rows=[stage(1,True),stage(1),stage(2),stage(2,True,request=3),stage(3),stage(3,True,powerGeneration=9),
              stage(4),stage(4,True,powerGeneration=True),stage(5),stage(5),stage(5,True),
              stage(6),stage(6,True,commandSucceeded=1),stage(7),stage(7,True,writerProcessCreation100ns='99'),
              stage(8,writerPid=38),stage(8,True,writerPid=39),stage(9,writerEnvelopeSchema=True),
              stage(True),stage(10,wakeSignalled=False),stage(10,True,commandSucceeded=True)]
        m=intake_receipt(make('mixed',rows,stage(7,True)),previous=make('old',rows[:1]),
                         neptune_status=True)['neptuneStatusIntakeV1']['members']
        view=index(m[name])
        self.assertEqual(view['unkeyedRows'],2)
        self.assertEqual(index(m[name+'.1'])['groups'][0]['relation'],'completion-only')
        groups={(g['reportedWriter'],g['relation'],g['completion']):g for g in view['groups']}
        pair=groups['export-writer','same-key','command-failed']['examples'][0]
        self.assertEqual((pair['queue']['line'],pair['completion']['line']),(2,1))
        self.assertEqual(pair['completion']['region'],'matched-prefix')
        self.assertEqual(pair['queue']['region'],'outside-prefix')
        self.assertEqual(pair['queue']['rawLineSha256'],hashlib.sha256(rows[1]).hexdigest())
        self.assertEqual(groups['export-writer','same-key','command-succeeded']['wake'],'wake-not-signalled')
        self.assertEqual({g['relation'] for g in view['groups']},{'same-key','request-conflict','duplicate-stage',
            'invalid-stage','queue-only','completion-only','different-power-observations','power-unverified'})
        self.assertEqual(sum(g['keys'] for g in view['groups']),11)
        gates=['scope-not-current','owner-changed','stop-requested','retry-superseded',
               'public-power-retired','repair-power-retired','owner-changed-after-call',
               'suspended-after-call','standard-exception','unknown-exception','checks-passed']
        cases=[stage(i,True,resumeGateV1=g,commandSucceeded=g=='checks-passed') for i,g in enumerate(gates,1)]
        cases.extend([stage(20,True,request=3,resumeGateV1='not-resume'),stage(21,True),
                      stage(22,True,resumeGateV1=['private-note']),stage(23,True,resumeGateV1='checks-passed'),
                      stage(24,True,resumeGateV1='not-evaluated'),stage(25,True,request=3,resumeGateV1='owner-changed')])
        records=[raw for v in cases for raw in (stage(json.loads(v)['ticket'],request=json.loads(v)['request']),v)]
        power=intake_receipt(make('gates',records),neptune_status=True)['neptuneStatusIntakeV1']['members'][name]['sensorPowerStagesV1']
        self.assertNotIn('private-note',json.dumps(power))
        self.assertEqual({g['resumeGateV1'] for g in power['groups'] if g['phase']=='completion'},
                         set(gates)|{'not-resume','unreported','invalid','conflict','unqualified'})
        self.assertEqual(sum(g['keys'] for g in power['ticketEvidenceV1']['groups']
                             if g['relation']=='unverified-resume-gate'),4)
        many=make('overflow',[stage(i+1) for i in range(513)])
        m=intake_receipt(many,neptune_status=True)['neptuneStatusIntakeV1']['members'][name]
        self.assertEqual(index(m),dict(state='index-limit',limit=512))
        self.assertEqual(m['sensorPowerStagesV1']['groups'][0]['rows'],513)

    def test_router_gyro_power_stages_keep_wake_and_completion_separate(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion.log'
        def line(stage,**extra):
            row=dict(event='gyro-power-'+stage,writerPid=37,writerEnvelopeSchema=1,powerLifecycle='ready',
                     powerGeneration=7,writerProcessCreation100ns=op['writerProcessCreation100ns'])
            return json.dumps(dict(row,**extra)).encode()+b'\n'
        def make(tag,member,raw):
            return self.make_zip('power-stages-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(member,raw)])
        def done(**extra):
            base=dict(request=4,ticket=2,commandSucceeded=False,generation=6,subscriptionsStopped=True,
                      powerAllowsSensors=True,suspendRequested=False,physicalSleepVerified=False)
            return line('command-completed',**dict(base,**extra))
        rows=[done(),done(),line('command-queued',request=4,ticket=2,completed=False,wakeSignalled=False),
              done(writerPid=38),done(commandSucceeded=0),done(ticket=0),done(request=3,commandSucceeded=True),
              line('resume-deferred',powerLifecycle='private-note',sessionDisplayState=0),
              line('early-pause-completed',source='os-suspend-callback',generation=4,
                   subscriptionsStopped=True,physicalSleepVerified=False),
              line('command-rejected',request='resume',reason='mailbox-admission-refused',phase='admission',
                   submissionAccepted=False,commandCompleted=False),
              line('command-rejected',request='resume',reason='private-reason'),done(ticket=8)]
        r=intake_receipt(make('new',name+'.1',b''.join(rows)),previous=make('old',name,rows[0]),neptune_status=True)
        view=r['neptuneStatusIntakeV1']['members'][name+'.1']['sensorPowerStagesV1']
        self.assertNotIn('private',json.dumps(view))
        groups={g['first']['line']:g for g in view['groups']}
        self.assertEqual(sum(g['bytes'] for g in view['groups']),sum(map(len,rows)))
        self.assertEqual(groups[1]['region'],'matched-prefix')
        self.assertEqual(groups[2]['outcome'],'command-failed')
        self.assertEqual(groups[2]['first']['powerLifecycle'],'ready')
        self.assertEqual(groups[2]['first']['writerProcessCreation100ns'],op['writerProcessCreation100ns'])
        self.assertEqual(groups[4]['first']['writerPid'],38)
        self.assertEqual(groups[2]['last']['ticket'],8)
        self.assertEqual(groups[2]['last']['rawLineSha256'],hashlib.sha256(rows[-1]).hexdigest())
        self.assertEqual(groups[3]['outcome'],'wake-not-signalled')
        self.assertEqual(groups[4]['reportedWriter'],'other-writer')
        self.assertEqual((groups[5]['rows'],groups[5]['outcome']),(2,'unknown'))
        self.assertEqual(groups[7]['request'],'suspend')
        self.assertEqual([groups[i]['outcome'] for i in range(7,12)],['command-succeeded','resume-deferred',
            'subscriptions-stopped','mailbox-admission-refused','unknown'])

    def test_router_gyro_device_change_hints_are_not_discoveries(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion.log'
        def line(phase,**changes):
            row=dict(event='windows-sensor-device-change',writerPid=37,writerEnvelopeSchema=1,
                     writerProcessCreation100ns=op['writerProcessCreation100ns'],phase=phase,
                     bindingGeneration=4,powerGeneration=2,deviceClass='private-device')
            if phase=='hint-queued':
                row.update(completed=False,wakeSignalled=True)
            else:
                row.update(hardwareReady=False,hint=12)
            return json.dumps(dict(row,**changes)).encode()+b'\r\n'
        def make(tag,member,raw):
            return self.make_zip('hints-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(member,raw)])
        rows=[line('hint-queued'),line('hint-queued'),line('hint-queued',wakeSignalled=False),
              line('ignored',reason='existing-source-preserved'),line('ignored',reason='private-reason'),
              line('discover-missing'),line('discovery-returned',bindingGenerationBefore=4,bindingGeneration=0,
                  winrtGyroObject=False,winrtAccelObject=False,providerRunning=False),
              line('discovery-exception'),line('hint-queued',completed=0),line('hint-queued',writerPid=38),
              line('hint-queued',bindingGeneration=5),line(['private-phase']),line('discover-missing',hint=True),
              line('ignored',event=None,kind='windows-sensor-device-change')]
        r=intake_receipt(make('new',name+'.1',b''.join(rows)),previous=make('old',name,rows[0]),neptune_status=True)
        view=r['neptuneStatusIntakeV1']['members'][name+'.1']['windowsDeviceChangeV1']
        self.assertNotIn('private',json.dumps(view))
        groups={g['first']['line']:g for g in view['groups']}
        self.assertEqual(sum(g['bytes'] for g in view['groups']),sum(map(len,rows[:-1])))
        self.assertEqual(groups[1]['region'],'matched-prefix')
        self.assertEqual(groups[2]['rows'],2)
        self.assertEqual(groups[2]['last']['bindingGeneration'],5)
        self.assertEqual(groups[2]['last']['rawLineSha256'],hashlib.sha256(rows[10]).hexdigest())
        self.assertNotIn('hint',groups[2]['first'])
        self.assertEqual(groups[3]['wakeSignalled'],'no')
        self.assertEqual(groups[4]['reason'],'existing-source-preserved')
        self.assertEqual(groups[6]['first']['hint'],12)
        self.assertEqual(groups[7]['first']['bindingGeneration'],0)
        self.assertNotIn('hint',groups[8]['first'])
        self.assertEqual(groups[10]['reportedWriter'],'other-writer')
        for i in (5,9,12,13):
            self.assertEqual(groups[i]['state'],'invalid')
        def links(tag,records):
            archive=make(tag,name,b''.join(records))
            return intake_receipt(archive,neptune_status=True)['neptuneStatusIntakeV1']['members'][name]['windowsDeviceChangeV1']
        def queue(n,**changes):
            return line('hint-queued',queuedHintV1=n,**changes)
        def ignored(n,**changes):
            return line('ignored',hint=n,reason='existing-source-preserved',**changes)
        records=[ignored(1),queue(1),queue(2),line('discover-missing',hint=2),
                 line('discovery-returned',hint=2,bindingGenerationBefore=4,bindingGeneration=11,
                      winrtGyroObject=False,winrtAccelObject=False,providerRunning=True),
                 queue(3),ignored(3,powerGeneration=3),queue(4),queue(4),ignored(4),
                 queue(5),ignored(5,writerPid=38),line('hint-queued'),ignored(6),queue(True),queue(0),
                 queue(7),ignored(7,bindingGeneration=6),queue(8),line('discover-missing',hint=8)]
        keyed=links('keyed',records)
        index=keyed['exportWriterLinksV1']
        self.assertEqual(index['counts'],{'ignored':1,'discovery-returned':1,'scope-conflict':2,
            'duplicate-role':1,'queue-only':1,'no-keyed-queue-in-member':1,'start-only':1})
        ref=index['firstByState']['ignored']['queue']
        self.assertEqual((ref['line'],ref['queuedHintV1']),(2,1))
        self.assertEqual(ref['rawLineSha256'],hashlib.sha256(records[1]).hexdigest())
        self.assertEqual(sum(g['rows'] for g in keyed['groups'] if g['queuedSerialState']=='invalid'),2)
        self.assertEqual(links('overflow',[queue(i+1) for i in range(513)])['exportWriterLinksV1'],
                         dict(state='index-limit',limit=512))
        bad=links('contradiction',[queue(1),ignored(1),ignored(1,hardwareReady=True),
            queue(2),ignored(2),queue(3,hint=4),ignored(4)])['exportWriterLinksV1']
        self.assertEqual(bad['counts'],{'invalid-keyed-row':3,'ignored':1})
        self.assertEqual(bad['firstByState']['invalid-keyed-row']['invalid']['line'],3)
        guide=dict(file=name,event='windows-sensor-device-change',queuePhase='hint-queued',claimField='hint',
                   identity=['writerPid','writerProcessCreation100ns','powerGeneration','bindingGeneration','queuedHintV1'],
                   returnBinding='bindingGenerationBefore',missingMeans='unkeyed',lostHintCountProven=False,
                   hardwareReadyProven=False)
        for i,mutation in enumerate(({},dict(returnBinding='bindingGeneration'),dict(identity=['queuedHintV1']),
                                     dict(lostHintCountProven=0),dict(hardwareReadyProven=True))):
            doc=json.dumps(dict(queuedHintV1=dict(guide,**mutation)))
            path=self.make_zip('hint-guide-'+str(i),[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),('AI-READING-GUIDE.json',doc)])
            meta=intake_receipt(path,neptune_status=True)['neptuneGuideV1']
            self.assertEqual(meta['queuedHintContractV1'],'incompatible' if mutation else 'recognized')

    def test_router_gyro_initialization_probe_mock_and_first_reading_are_distinct(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion.log'
        def line(**changes):
            row=dict(event='sensor-initialised',writerPid=37,writerEnvelopeSchema=1,
                     writerProcessCreation100ns=op['writerProcessCreation100ns'],
                     initializationEvidence='winrt-probe-complete-before-legacy-start',
                     generation=2,gyro=False,accel=False,mockHandshake=False,
                     sensorFamily='',accelSensorFamily='',deviceId='private-device')
            return json.dumps(dict(row,**changes)).encode()+b'\r\n'
        def make(tag,member,raw):
            return self.make_zip('init-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(member,raw)])
        hc=dict(initializationEvidence='first-real-timestamped-sdk-reading',gyro=True,
                sensorFamily='sensorapi',sourceRoute='hc-windows-sensorapi')
        mock=dict(mockHandshake=True,gyro=True,accel=True,sensorFamily='mock')
        rows=[line(),line(sensorApiFallbackPending=True),line(**mock),line(**hc,completePairObserved=False),
              line(**hc,completePairObserved=0),line(initializationEvidence='first-real-timestamped-reading',
              accel=True,accelSensorFamily='sensorapi'),line(generation=True),line(writerPid=38),
              line(generation=4294967297,hcWindowsSensorApiFallbackPending=True),
              line(event=None,kind='sensor-initialised'),line(initializationEvidence=['private'])]
        r=intake_receipt(make('new',name+'.1',b''.join(rows)),previous=make('old',name,rows[0]),neptune_status=True)
        member=r['neptuneStatusIntakeV1']['members'][name+'.1']
        view=member['sensorInitializationV1']
        self.assertNotIn('private',json.dumps(view))
        self.assertNotIn('winrtProbeV1',member)
        groups={g['first']['line']:g for g in view['groups']}
        self.assertEqual([groups[i]['phase'] for i in range(1,8)],['winrt-probe','winrt-probe',
            'mock-handshake','hc-first-reading','conflict','msi-first-reading','invalid'])
        self.assertEqual(groups[1]['region'],'matched-prefix')
        self.assertEqual(groups[2]['first']['msiPending'],'yes')
        self.assertEqual(groups[2]['first']['hcPending'],'unknown')
        self.assertEqual(groups[2]['last']['hcPending'],'yes')
        self.assertEqual(groups[2]['last']['generation'],4294967297)
        self.assertEqual(groups[2]['last']['rawLineSha256'],hashlib.sha256(rows[8]).hexdigest())
        self.assertEqual(groups[8]['reportedWriter'],'other-writer')
        self.assertEqual(sum(g['rows'] for g in view['groups']),10)
        self.assertEqual(sum(g['bytes'] for g in view['groups']),sum(map(len,rows))-len(rows[9]))

    def test_router_gyro_winrt_probe_no_neptune_or_adjacent_fallback_inference(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion.log'
        def line(**extra):
            row=dict(event='gyro-unavailable',family='winrt',reason='no-default-gyrometer',
                     sensorApiFallbackPending=False,writerPid=37,writerEnvelopeSchema=1,
                     writerProcessCreation100ns=op['writerProcessCreation100ns'])
            return json.dumps(dict(row,**extra)).encode()+b'\n'
        probe=dict(generation=4294967297,caught='winrt-hresult',accelPresent=False,hcFallbackPending=True)
        rows=[line(event='sensor-initialised',generation=9,hcWindowsSensorApiFallbackPending=True),
              line(),line(winrtProbeV1=probe),line(winrtProbeV1=dict(probe,generation=True)),
              line(winrtProbeV1=dict(probe,caught='private')),line(writerPid=38,winrtProbeV1=probe),
              line(event=None,kind='gyro-unavailable')]
        archive=self.make_zip('winrt-probe',[(EXPORT_MANIFEST_NAME,manifest),
            ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name,b''.join(rows))])
        m=intake_receipt(archive,neptune_status=True)['neptuneStatusIntakeV1']['members'][name]
        self.assertEqual(m['exportWriterGroups'],[])
        self.assertNotIn('private',json.dumps(m))
        groups={g['first']['line']:g for g in m['winrtProbeV1']['groups']}
        self.assertEqual(set(groups),{2,3,4,6})
        self.assertEqual((groups[2]['state'],groups[2]['hcFallbackPending']),('legacy','unknown'))
        self.assertNotIn('generation',groups[2]['first'])
        self.assertEqual(groups[3]['first']['generation'],4294967297)
        self.assertEqual(groups[3]['first']['rawLineSha256'],hashlib.sha256(rows[2]).hexdigest())
        self.assertEqual((groups[4]['state'],groups[4]['rows']),('invalid',2))
        self.assertEqual(groups[6]['reportedWriter'],'other-writer')
        guide=dict(file=name,event='gyro-unavailable',family='winrt',reason='no-default-gyrometer',
                   fields=['generation','caught','accelPresent','hcFallbackPending'],
                   caught=['none','winrt-hresult','unknown-exception'],generationScope='post-probe-binding',
                   msiPendingField='sensorApiFallbackPending',missingMeans='unknown',
                   controllerImuLossProven=False,fallbackOutcomeProven=False)
        for i,patch in enumerate(({},dict(fallbackOutcomeProven=0),dict(controllerImuLossProven=True),
                                  dict(generationScope='power'),dict(caught=['private']))):
            doc=json.dumps(dict(winrtProbeV1=dict(guide,**patch)))
            path=self.make_zip('probe-guide-'+str(i),[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),('AI-READING-GUIDE.json',doc)])
            meta=intake_receipt(path,neptune_status=True)['neptuneGuideV1']
            self.assertEqual(meta['winrtProbeContractV1'],'incompatible' if patch else 'recognized')
            self.assertNotIn('private',json.dumps(meta))

    def test_router_gyro_retirement_subset_is_not_periodic_or_extra_bytes(self):
        from route_log_field_returns import intake_receipt
        from log_lane_audit import SENSOR_RETIREMENT_DOMAIN
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion.log'
        def make(tag,member,data):
            return self.make_zip('retirement-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(member,data)])
        def line(code,**extra):
            failure=dict(schema=1,kind='winrt-hresult',codeKnown=True,codeDomain=SENSOR_RETIREMENT_DOMAIN,code=code)
            row=dict(event='gyro-power-interval-reset-failed',sensor='gyro',failure=failure,
                     writerPid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],writerEnvelopeSchema=1)
            return json.dumps(dict(row,**extra)).encode()+b'\r\n'
        prefix=line(7)
        suffix=[line(8),line(8),line(0xffffffff),line(True),line(0,sensor='accel',ok=False),
                line(2,writerPid=38),line(3,writerPid=39),line(0,sensor='private-value',failure=None),
                line(4,event='gyro-power-unsubscribe-failed'),
                line(8,event=None,kind='gyro-power-interval-reset-failed')]
        raw=prefix+b''.join(suffix)
        r=intake_receipt(make('new',name+'.1',raw+b'{'),previous=make('old',name,prefix),neptune_status=True)
        member=r['neptuneStatusIntakeV1']['members'][name+'.1']
        v=member['sensorRetirementV1']
        self.assertNotIn('private-value',json.dumps(v))
        self.assertEqual(sum(g['bytes'] for g in member['gyroLaneVolumeV1']['groups']),len(raw))
        self.assertEqual(sum(g['bytes'] for g in v['groups']),len(raw)-len(suffix[-1]))
        groups={g['first']['line']:g for g in v['groups']}
        self.assertEqual(set(groups),{1,2,5,6,7,9,10})
        self.assertEqual(groups[1]['region'],'matched-prefix')
        self.assertEqual(groups[2]['rows'],3)
        self.assertEqual(groups[2]['first']['hresult'],8)
        ref=groups[2]['firstDifferentCodeV1']
        self.assertEqual((ref['line'],ref['hresult']),(4,0xffffffff))
        self.assertEqual(ref['rawLineSha256'],hashlib.sha256(suffix[2]).hexdigest())
        self.assertNotIn('hresult',groups[5]['first'])
        self.assertEqual(groups[6]['first']['hresult'],0)
        self.assertNotIn('firstDifferentCodeV1',groups[7])
        self.assertEqual(groups[9]['sensor'],'unclassified')
        self.assertEqual(groups[10]['operation'],'unsubscribe')

    def test_router_sd_intervals_use_distinct_admissions_not_neighbor_lines(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest(tick='9000')
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion-samples.log'
        def line(n,t,**changes):
            row=dict(event='gyro-status-second',writerEnvelopeSchema=1,writerPid=37,
                     writerProcessCreation100ns=op['writerProcessCreation100ns'],sampleTickMs=t)
            if n is not None:
                row['gyroStatusAdmissionV1']=n
            return json.dumps(dict(row,**changes)).encode()+b'\n'
        a,b,c,d,e=line(1,100),line(2,1100),line(3,3100),line(4,6100),line(6,9000)
        def read(tag,rotation,reverse=False):
            entries=[(name,a+c+e+line(7,15000)),(name+'.1',rotation)]
            path=self.make_zip('distinct-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),
                *(entries[::-1] if reverse else entries)])
            return intake_receipt(path,neptune_status=True)['neptuneStatusIntakeV1']
        v=read('base',b+c+d)
        series=v['gyroAdmissionIntervalsV1']
        self.assertEqual(series,read('reverse',b+c+d,True)['gyroAdmissionIntervalsV1'])
        self.assertEqual(series['counts'],{'1toUnder2s':1,'atLeast2s':2,'ordinalGap':1})
        pair=series['longestConsecutive']
        self.assertEqual(pair['deltaMs'],3000)
        self.assertEqual((pair['before']['member'],pair['after']['member']),(name,name+'.1'))
        self.assertEqual(pair['before']['rawLineSha256'],hashlib.sha256(c).hexdigest())
        self.assertEqual(pair['after']['byteOffset'],len(b+c))
        self.assertEqual(read('gap',a)['gyroAdmissionIntervalsV1']['counts'],{'ordinalGap':2})
        self.assertNotIn('longestConsecutive',read('gaps-only',a)['gyroAdmissionIntervalsV1'])
        for tag,tail in [('partial',b'{'),('conflict',line(3,3101)),('invalid',line(True,8100)),
                         ('legacy',line(None,8100)),('saturated',line(2**53-1,8100)),
                         ('clock',line(2,500))]:
            self.assertNotIn('gyroAdmissionIntervalsV1',read(tag,tail),tag)

    def test_router_sd_status_long_interval_routes(self):
        from measure_log_zip_delta import _gyro_tick_neighbor
        deck=dict(writerEnvelopeSchema=1,sourceFamily='neptune-hid',neptuneSelectionV1='current',
                  sequenceScopeV1='windows-counters-only;neptuneReceiptV1-for-selected-sample',
                  neptuneSampleCurrent=True,neptuneReceiptV1=dict(sequence=3,revision=2,powerGeneration=4,
                  rawGeneration=7,capturedTickMs=99,ageMs=1))
        other=dict(writerEnvelopeSchema=1,sourceFamily='',neptuneSelectionV1='other-route',
                   sequenceScopeV1='windows-counters-only',neptuneSampleCurrent=False,neptuneReceiptV1=None)
        empty=dict(deck,neptuneSelectionV1='frame-unavailable',neptuneSampleCurrent=False,neptuneReceiptV1=None)
        for left,right,label in [(deck,other,'current-to-other'),(other,empty,'other-to-no-snapshot'),
                (empty,other,'no-snapshot-to-other'),(other,other,'other-to-other'),
                (deck,dict(other,neptuneSampleCurrent=0),'unqualified'),
                (deck,dict(other,neptunePairGateV1='admitted'),'unqualified'),
                (deck,dict(other,neptuneProcessorPathV1='private'),'unqualified'),
                (deck,dict(other,sourceFamily='neptune-hid'),'unqualified'),
                (deck,dict(other,neptuneReceiptV1={}),'unqualified'),
                (deck,dict(other,neptuneSelectionV1=None),'unqualified'),
                (dict(deck,windowsView={}),other,'unqualified')]:
            view={}
            prior=_gyro_tick_neighbor(view,None,dict(left,sampleTickMs=100),1,0,b'a\n',2,2100)
            _gyro_tick_neighbor(view,prior,dict(right,sampleTickMs=2100),2,2,b'b\n',2,2100)
            group=view['longRoutePairsV1']['cross-prefix'][label]
            self.assertEqual(group['pairs'],1)
            self.assertEqual(group['first']['after']['byteOffset'],2)
            self.assertEqual(group['first']['generationRelation'],'unqualified')
            self.assertNotIn('private',json.dumps(view))

    def test_router_neptune_status_optional_verified_draft(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion-samples.log'
        def make(tag,entries):
            return self.make_zip('neptune-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*entries])
        def line(**kw):
            row=dict(event='gyro-status-second',writerPid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                     writerEnvelopeSchema=1,sourceFamily='neptune-hid',sampleTickMs=200,neptuneSampleCurrent=True,
                     neptuneSelectionV1='current',processorReady=False,rawText='private-message',
                     neptuneReceiptV1=dict(sequence=1,revision=2,powerGeneration=3,rawGeneration=4,capturedTickMs=199,ageMs=1))
            return json.dumps(dict(row,**kw)).encode()+b'\n'
        def marked(n,tick):
            return line(gyroStatusAdmissionV1=n,sampleTickMs=tick,neptuneReceiptV1=dict(sequence=1,
                        revision=2,powerGeneration=3,rawGeneration=4,capturedTickMs=tick-1,ageMs=1))
        a=marked(1,200)
        alias=a.replace(b'"event":',b'"eventName":')
        prior_plan=line(outputNeutralPlanV1='deck-ui')
        base_plan=make('plan-old',[(name,prior_plan)])
        plan_tail=(line(sampleTickMs=240,outputNeutralPlanV1='none')+
                   line(sampleTickMs=241,outputNeutralPlanV1='cleanup')+
                   line(sampleTickMs=True,outputNeutralPlanV1='cleanup')+
                   line(sampleTickMs=239,outputNeutralPlanV1=['private'])+
                   line(sampleTickMs=242,writerPid=55,outputNeutralPlanV1='deck-ui')+
                   line(sampleTickMs=243,sourceFamily='',outputNeutralPlanV1='other-neutral')+alias)
        plan_zip=make('plan-new',[(name+'.1',prior_plan+plan_tail)])
        timed=intake_receipt(plan_zip,previous=base_plan,neptune_status=True)['neptuneStatusIntakeV1']['members'][name+'.1']
        plans=timed['exportWriterFieldsV1']['outputNeutralPlanV1']['plansByTickV1']
        self.assertEqual(plans,{'matched-prefix':{'before':{'deck-ui':1}},
                                'outside-prefix':{'tied':{'none':1},'after':{'cleanup':1},
                                                  'unknown':{'unqualified':1},'before':{'invalid':1}}})
        self.assertEqual(timed['otherExportWriterFieldsV1']['outputNeutralPlanV1']['plansByTickV1'],
                         {'outside-prefix':{'after':{'other-neutral':1}}})
        def ticks(*values):
            return b''.join(line(sampleTickMs=t) for t in values)
        start=ticks(1,2)
        prior_ticks=make('ticks-before',[(name,start)])
        payload=start+ticks(3,3,1,2,True,2)+alias+ticks(5)+line(writerPid=38)+ticks(6,241,8)
        archive=make('ticks-after',[(name+'.1',payload),(name,ticks(9))])
        status=intake_receipt(archive,previous=prior_ticks,neptune_status=True)['neptuneStatusIntakeV1']
        intervals=status['members'][name+'.1']['gyroLaneVolumeV1']['statusTickNeighborsV1']
        self.assertEqual(intervals['counts'],{'matched-prefix':{'under1s':1},'cross-prefix':{'under1s':1},
                                             'outside-prefix':{'tied':1,'reversed':1,'under1s':1}})
        self.assertNotIn('statusTickNeighborsV1',status['members'][name]['gyroLaneVolumeV1'])
        self.assertNotIn('private',json.dumps(intervals))
        self.assertEqual(intervals['longestPositive']['after']['line'],2)
        self.assertEqual(set(intervals['longestByRegionV1']),{'matched-prefix','cross-prefix','outside-prefix'})
        self.assertNotIn('longIntervalsV1',intervals)
        def endpoint(t,power=3,generation=4,**extra):
            return dict(event='gyro-status-second',writerEnvelopeSchema=1,sampleTickMs=t,
                        sourceFamily='neptune-hid',neptuneSampleCurrent=True,
                        neptuneReceiptV1=dict(sequence=1,revision=2,powerGeneration=power,rawGeneration=generation,
                                              capturedTickMs=t-1,ageMs=1),**extra)
        from measure_log_zip_delta import _gyro_tick_neighbor
        for row,expected in [(endpoint(2200),'same-generations'),(endpoint(2200,generation=5),'raw-changed'),
                (endpoint(2200,power=5),'power-changed'),(endpoint(2200,power=True),'unqualified'),
                (endpoint(2200,generation=0),'unqualified'),(endpoint(2200,windowsView={}),'unqualified'),
                (dict(endpoint(2200),sourceFamily='private'),'unqualified')]:
            view={}
            start_row=endpoint(200,motionEnabled=False)
            prior=_gyro_tick_neighbor(view,None,start_row,1,0,b'a\n',0,2200)
            _gyro_tick_neighbor(view,prior,row,2,2,b'b\n',0,2200)
            self.assertEqual(view['longIntervalsV1'],{'outside-prefix':{expected:1}})
            self.assertEqual(view['longestPositive']['generationRelation'],expected)
            self.assertIs(view['longestPositive']['before']['motionEnabled'],False)
            self.assertNotIn('private',json.dumps(view))
        alias_result=intake_receipt(make('alias-only',[(name,alias)]),neptune_status=True)
        self.assertTrue(alias_result['neptuneStatusIntakeV1']['statusWitnessWithheld'])
        prefix=a+alias
        earlier=make('volume-before',[(name,prefix)])
        tail=[line(),alias,line(ok=False),line(event='private-event'),line(writerPid=38),b'bad\n']
        data=prefix+b''.join(tail)
        for target in (name,name+'.1'):
            archive=make('volume-'+target,[(target,data+b'{')])
            report=intake_receipt(archive,previous=earlier,neptune_status=True)
            member=report['neptuneStatusIntakeV1']['members'][target]
            volume=member['gyroLaneVolumeV1']
            self.assertEqual(member['matchedPrefixBytes'],len(prefix))
            self.assertEqual(member['unterminatedTailBytes'],1)
            self.assertEqual((volume['completeLines'],volume['completeLineBytes']),(8,len(data)))
            self.assertNotIn('private',json.dumps(volume))
            self.assertEqual(sum(g['bytes'] for g in volume['groups']),len(data))
            self.assertEqual(sum(g['rows'] for g in volume['groups']),8)
            old,=[g for g in volume['groups'] if g['region']=='matched-prefix']
            self.assertEqual((old['rows'],old['bytes'],old['aliasRows'],old['aliasBytes']),(2,len(prefix),1,len(alias)))
            new={(g['kind'],g['reportedWriter']):g for g in volume['groups'] if g['region']=='outside-prefix'}
            self.assertEqual(set(new),{('periodic-sample','export-writer'),('explicit-failure','export-writer'),
                ('other-event','export-writer'),('periodic-sample','other-writer'),('unclassified','writer-unresolved')})
            first=new['periodic-sample','export-writer']
            self.assertEqual((first['rows'],first['aliasRows'],first['aliasBytes']),(2,1,len(alias)))
            self.assertEqual(first['first']['byteOffset'],len(prefix))
            for g in new.values():
                ref=g['first']
                self.assertEqual(ref['member'],target)
                self.assertEqual(ref['rawLineSha256'],hashlib.sha256(tail[ref['line']-3]).hexdigest())
        for tag,other,state in [('alias',alias,'incomplete-carriers'),('same',a,'observed'),('copy',marked(1,210),'conflicting-copies'),
                                ('gap',marked(2,201),'cadence-conflict'),('back',marked(2,199),'tick-order-conflict'),
                                ('legacy',line(),'partial-markers'),('tail',a[:-1],'incomplete-carriers')]:
            z=make('admission-'+tag,[(name,a),(name+'.1',other)])
            result=intake_receipt(z,neptune_status=True)
            status=result['neptuneStatusIntakeV1']
            self.assertEqual(status['gyroStatusAdmissionsV1']['state'],state)
            self.assertEqual('处理器未就绪' in broadcast_summary(result)['message'],state=='observed')
            if state in ('conflicting-copies','cadence-conflict','tick-order-conflict'):
                refs=status['gyroAdmissionConflictV1']['rows']
                self.assertEqual({r['rawLineSha256'] for r in refs},{hashlib.sha256(x).hexdigest() for x in (a,other)})
        doc=self._router_queue_doc(op)
        q=doc["inputCaptureQueueEvidence"]
        for tick in (241,242):
            z=self.make_zip('queue-status-'+str(tick),[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(doc)),(name,marked(1,tick))])
            result=intake_receipt(z,neptune_status=True)
            state=result['neptuneStatusIntakeV1']['gyroAdmissionQueueV1']['state']
            self.assertEqual(state,'compared' if tick==241 else 'clock-conflict')
            draft=broadcast_summary(result)
            self.assertEqual(draft['state'],'draft')
            self.assertEqual('处理器未就绪' in draft['message'],tick==241)
        def paired(tag,ordinal,start,tick,due,birth=op['writerProcessCreation100ns'],off=None):
            m=self.manifest(ordinal=str(ordinal),tick=str(start),birth=birth)
            operation=json.loads(m.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
            queue=dict(q,snapshotTickMs=tick,writerProcessCreation100ns=birth,gyroStatusDueV1=due)
            if due is None:
                del queue['gyroStatusDueV1']
            if off is not None:
                queue['gyroLastGateOffOrdinalV1']=off
            d=dict(doc,exportOperation=operation,inputCaptureQueueEvidence=queue)
            return self.make_zip('queue-pair-'+tag,[(EXPORT_MANIFEST_NAME,m),
                ('log-export-availability.json',json.dumps(d)),(name,marked(1,300) if ordinal==2 else b'')])
        gate_now=paired('now-off',2,400,450,4,off=3)
        for tag,tick,due,off,expected in [('older',350,2,1,'higher-than-previous-due'),
                ('overlap',350,3,1,'previously-counted'),('repeat',350,4,3,'unchanged'),
                ('regress',350,4,4,'ordinal-regression'),('legacy',350,2,None,None),
                ('tie-clock',450,2,1,None),('reverse-clock',460,2,1,None)]:
            prior_gate=paired('gate-'+tag,1,240,tick,due,off=off)
            got=intake_receipt(gate_now,previous=prior_gate,neptune_status=True)
            self.assertEqual(got.get('gyroGateObservationV1',{}).get('comparison'),expected,tag)
            if expected:
                self.assertEqual(got['gyroGateObservationV1']['previousZipSha256'],
                                 hashlib.sha256(prior_gate.read_bytes()).hexdigest())
        now=paired('current',2,400,450,1)
        for tag,tick,due,birth,blocked in [
                ('drop',250,3,op['writerProcessCreation100ns'],True),
                ('tie',450,3,op['writerProcessCreation100ns'],False),
                ('normal',250,0,op['writerProcessCreation100ns'],False),
                ('absent',250,None,op['writerProcessCreation100ns'],False),
                ('limit',250,2**53-1,op['writerProcessCreation100ns'],False),
                ('foreign',250,3,'123',False)]:
            prev=paired(tag,1,240,tick,due,birth)
            result=intake_receipt(now,previous=prev,neptune_status=True)
            view=result['neptuneStatusIntakeV1']
            self.assertEqual('gyroQueueRegressionV1' in view,blocked,tag)
            draft=broadcast_summary(result)
            self.assertEqual(draft['state'],'draft')
            self.assertEqual('处理器未就绪' in draft['message'],not blocked,tag)
            self.assertEqual('累计计数倒退' in draft['message'],blocked,tag)
            if blocked:
                cuts=view['gyroQueueRegressionV1']['queueSnapshotsV1']
                self.assertEqual([(r['archiveSha256'],r['snapshotTickMs'],r['gyroStatusDueV1']) for r in cuts],
                    [(hashlib.sha256(prev.read_bytes()).hexdigest(),250,3),(result['zipSha256'],450,1)])
        # The previous queue already counted #1. A later tick for that
        # same admission is impossible even if the counter never decreased.
        for tag,tick,due,conflict in [('later',299,1,True),('tied-row',300,1,False),
                                      ('earlier',301,1,False),('higher',299,0,False)]:
            prev=paired(tag,1,240,tick,due)
            result=intake_receipt(now,previous=prev,neptune_status=True)
            view=result['neptuneStatusIntakeV1']
            self.assertEqual('gyroPreviousQueueConflictV1' in view,conflict,tag)
            self.assertNotIn('gyroQueueRegressionV1',view)
            draft=broadcast_summary(result)
            self.assertEqual(draft['state'],'draft')
            self.assertEqual('处理器未就绪' in draft['message'],not conflict,tag)
            if conflict:
                evidence=view['gyroPreviousQueueConflictV1']
                self.assertEqual(evidence['snapshot']['archiveSha256'],hashlib.sha256(prev.read_bytes()).hexdigest())
                self.assertEqual(evidence['status']['archiveSha256'],result['zipSha256'])
                self.assertEqual(evidence['status']['rawLineSha256'],hashlib.sha256(marked(1,300)).hexdigest())
        from measure_log_zip_delta import measure_snapshot
        prev=paired('prior-bound',1,240,299,1)
        later=paired('no-current-cut',2,280,450,None)
        with patch('measure_log_zip_delta.measure_snapshot',wraps=measure_snapshot) as measure:
            result=intake_receipt(later,previous=prev,neptune_status=True)
            measure.assert_called_once()
            self.assertEqual(measure.call_args.args[0],later)
        view=result['neptuneStatusIntakeV1']
        self.assertNotIn('gyroAdmissionQueueV1',view)
        self.assertTrue(view['statusWitnessWithheld'])
        self.assertEqual(view['gyroPreviousQueueConflictV1']['status']['sampleTickMs'],300)
        for invalid in (paired('same-ordinal',2,240,299,1),paired('wrong-order',1,290,299,1)):
            view=intake_receipt(later,previous=invalid,neptune_status=True)['neptuneStatusIntakeV1']
            self.assertNotIn('gyroPreviousQueueConflictV1',view)
        foreign=line(writerPid=38)+line(writerProcessCreation100ns='123')
        raw=foreign+line(neptuneReceiptV1={})+line()+b'partial'
        path=make('mixed',[(name,raw)])
        with patch('measure_log_zip_delta.measure_snapshot',side_effect=AssertionError('unexpected status pass')):
            self.assertNotIn('neptuneStatusIntakeV1',intake_receipt(path))
        r=intake_receipt(path,neptune_status=True)
        view=r['neptuneStatusIntakeV1']
        self.assertEqual(view['state'],'partial')
        self.assertEqual(view['members'][name]['otherOrUnboundRows'],2)
        self.assertNotIn('private-message',json.dumps(view))
        draft=broadcast_summary(r)
        self.assertIn(name+' 第 4 行（导出开始前',draft['message'])
        for tick,expected in [(240,'与导出开始同刻'),(241,'导出开始后')]:
            data=line(sampleTickMs=tick,neptuneReceiptV1=dict(sequence=1,revision=2,powerGeneration=3,
                      rawGeneration=4,capturedTickMs=tick,ageMs=0))
            timed=intake_receipt(make(str(tick),[(name,data)]),neptune_status=True)
            self.assertIn(expected,broadcast_summary(timed)['message'])
        self.assertFalse(draft['sent'])
        self.assertEqual(broadcast_summary(r,announced=[r['zipSha256']])['state'],'withheld-duplicate')
        digest=r['zipSha256']
        for previous in ([digest.upper()],digest.upper(),iter(['a'*64,digest.upper()]),
                         [digest[:8],digest.upper()]):
            result=broadcast_summary(r,announced=previous)
            self.assertEqual(result['state'],'withheld-duplicate')
            self.assertNotIn('message',result)
        for invalid in (digest+'f',digest[:12],['private'+digest],[None],digest.encode(),None):
            result=broadcast_summary(r,announced=invalid)
            self.assertEqual(result['state'],'withheld-review')
            self.assertNotIn('message',result)
            self.assertNotIn('private',json.dumps(result))
        self.assertEqual(broadcast_summary(r,announced=['b'*64])['state'],'draft')
        capture='input-capture.jsonl'
        def imu(**kw):
            row=dict(kind='controller-family-imu',family='neptune-hid',writerPid=37,
                     writerProcessCreation100ns=op['writerProcessCreation100ns'],powerGeneration=3,rawGeneration=4,
                     capturedAt=199,t=201,sampleAgeMs=2,neptuneRevSeqV1=[2,1],
                     dps=dict(x=1,y=2,z=3),g=dict(x=4,y=5,z=6))
            return json.dumps(dict(row,**kw)).encode()+b'\n'
        old_imu=imu()
        prior=make('imu-prior',[(capture,old_imu)])
        for tag,first,second,state in [
                ('prefix',old_imu,imu(writerPid=38),'consistent-axes'),
                ('other',imu(rawGeneration=9),imu(neptuneRevSeqV1=[2,2]),'no-retained-key'),
                ('late',imu(t=241),imu(powerGeneration=5),'only-after-start'),
                ('conflict',old_imu,imu(g=dict(x=0,y=0,z=0)),'conflicting-axes'),
                ('invalid',old_imu,imu(g=True),'invalid-axes'),
                ('incomplete',old_imu,b'{','partial'),
                ('legacy',imu(neptuneRevSeqV1=None),imu(writerPid=38),'no-retained-key')]:
            current=make('imu-'+tag,[(name,line()),(capture+'.prev',first),(capture,second)])
            receipt=intake_receipt(current,previous=prior,neptune_status=True,capture_volume=True)
            witness=receipt['neptuneStatusIntakeV1']['members'][name]['exportWriterGroups'][0]
            match=witness['processorImuMatchV1']
            self.assertEqual(match['state'],state,tag)
            if tag=='prefix':
                self.assertEqual(match['first']['member'],capture+'.prev')
                self.assertEqual(match['first']['rawLineSha256'],hashlib.sha256(old_imu).hexdigest())
                self.assertEqual(match['first']['region'],'prefix')
            if tag=='conflict':
                self.assertEqual(match['conflict']['rawLineSha256'],hashlib.sha256(second).hexdigest())
                self.assertIn('同键轴值冲突',broadcast_summary(receipt)['message'])
            self.assertNotIn('dps',json.dumps(match))
        for tag,first,second,expected in [
                ('power',imu(powerGeneration=9),imu(writerPid=38),'other-power-only'),
                ('raw',imu(rawGeneration=9),imu(powerGeneration=9),'other-raw-only'),
                ('seq',imu(neptuneRevSeqV1=[2,9]),imu(rawGeneration=9),'other-sequence'),
                ('revision',imu(neptuneRevSeqV1=[5,1]),imu(t=250),'same-generation'),
                ('both',imu(neptuneRevSeqV1=[2,9]),old_imu,'exact-and-other-sequence'),
                ('after',imu(t=250),imu(writerPid=38),'no-keyed-rows'),
                ('broken',imu(rawGeneration=9),b'{','partial')]:
            current=make('gen-'+tag,[(name,line()),(capture+'.prev',first),(capture,second)])
            result=intake_receipt(current,previous=prior,neptune_status=True,capture_volume=True)
            witness=result['neptuneStatusIntakeV1']['members'][name]['exportWriterGroups'][0]
            ctx=witness['processorImuMatchV1']['generationContextV1']
            self.assertEqual(ctx['state'],expected,tag)
            if tag=='raw':
                self.assertEqual((ctx['writerRows'],ctx['samePowerRows'],ctx['sameGenerationRows']),(2,1,0))
                self.assertEqual(ctx['firstSamePower']['rawGeneration'],9)
                self.assertIn('仅见其他原始输入代次',broadcast_summary(result)['message'])
                self.assertEqual(ctx['firstSamePower']['rawLineSha256'],hashlib.sha256(first).hexdigest())
            if tag in ('seq','both'):
                self.assertEqual(ctx['otherSequence']['sequence'],9)
                self.assertEqual(ctx['otherSequence']['rawLineSha256'],hashlib.sha256(first).hexdigest())
        axes=[1,-0.0,3,4,5,6]
        def selected(values):
            status=json.loads(line())
            status['neptuneReceiptV1']['notReadyAxesV1']=values
            return json.dumps(status).encode()+b'\n'
        matching=imu(dps=dict(x=1,y=-0.0,z=3))
        repeated=selected(axes)*4
        different=selected([9]*6)
        later=make('late-axes',[(name,repeated+different*2),(capture,matching)])
        result=intake_receipt(later,neptune_status=True,capture_volume=True)
        summary=result['neptuneStatusIntakeV1']['processorInputsV1']
        self.assertEqual(summary['comparisons'],{'same':4,'different':2})
        pair=summary['firstDifferenceV1']
        self.assertEqual(pair['status']['line'],5)
        self.assertEqual(pair['status']['rawLineSha256'],hashlib.sha256(different).hexdigest())
        self.assertEqual(pair['capture']['rawLineSha256'],hashlib.sha256(matching).hexdigest())
        draft=broadcast_summary(result)['message']
        self.assertIn(name+' 第 5 行',draft)
        self.assertIn(capture+' 第 1 行',draft)
        self.assertNotIn('axisSha256',draft)
        another=json.loads(different)
        another['neptuneReceiptV1']['sequence']=9
        later_key=make('second-key',[(name,repeated+json.dumps(another).encode()+bytes([10])),
                       (capture,matching+imu(neptuneRevSeqV1=[2,9]))])
        result=intake_receipt(later_key,neptune_status=True,capture_volume=True)
        summary=result['neptuneStatusIntakeV1']['processorInputsV1']
        self.assertEqual(summary['comparisons'],{'same':4,'different':1})
        self.assertEqual(summary['firstDifferenceV1']['capture']['line'],2)
        with patch('route_log_field_returns._StatusInputIndex.limit',1):
            limited=intake_receipt(later_key,neptune_status=True,capture_volume=True)
            self.assertEqual(limited['neptuneStatusIntakeV1']['processorInputsV1'],
                             dict(state='index-limit',rows=5,variantLimit=1))
        blocked=make('withheld-axes',[(name,repeated+different+marked(1,210)),(capture,matching)])
        status=intake_receipt(blocked,neptune_status=True,capture_volume=True)['neptuneStatusIntakeV1']
        self.assertTrue(status['statusWitnessWithheld'])
        self.assertNotIn('processorInputsV1',status)
        old=make('prior-axes',[(name,repeated+different*2)])
        latest=make('fresh-axes',[(name,repeated+different*2+selected(axes)),(capture,matching)])
        result=intake_receipt(latest,previous=old,neptune_status=True,capture_volume=True)
        self.assertEqual(result['neptuneStatusIntakeV1']['processorInputsV1']['comparisons'],{'same':1})
        self.assertNotIn('六轴不一致',broadcast_summary(result)['message'])
        for tag,values,data,state,comparison in [
                ('equal',axes,matching,'finite','same'),
                ('zero',axes,imu(dps=dict(x=1,y=0.0,z=3)),'finite','different'),
                ('bad',[True,2,3,4,5,6],matching,'invalid','not-compared'),
                ('short',[1,2,3],matching,'invalid','not-compared'),
                ('private',['private-axis']*6,matching,'invalid','not-compared'),
                ('partial',axes,matching+b'{','finite','not-compared'),
                ('absent',axes,imu(rawGeneration=5),'finite','not-compared'),
                ('conflicting',axes,matching+old_imu,'finite','not-compared')]:
            current=make('axes-'+tag,[(name,selected(values)),(name+'.1',selected([9]*6)),(capture,data)])
            result=intake_receipt(current,neptune_status=True,capture_volume=True)
            members=result['neptuneStatusIntakeV1']['members']
            sample=members[name]['exportWriterGroups'][0]['processorInputV1']
            self.assertEqual((sample['state'],sample['captureComparison']),(state,comparison),tag)
            self.assertNotIn('axisSha256',broadcast_summary(result)['message'])
            if tag=='equal':
                other=members[name+'.1']['exportWriterGroups'][0]['processorInputV1']
                self.assertEqual(other['captureComparison'],'different')
            self.assertNotIn('private-axis',json.dumps(result))
            self.assertNotIn('notReadyAxesV1',json.dumps(result))
            summary=result['neptuneStatusIntakeV1']['processorInputsV1']
            reasons=summary.get('notComparedByReasonV1',{})
            self.assertEqual(sum(v['rows'] for v in reasons.values()),summary['comparisons'].get('not-compared',0))
            expected={'partial':'partial','absent':'no-retained-key','conflicting':'conflicting-axes'}.get(tag)
            if expected:
                self.assertEqual(reasons[expected]['rows'],2)
            elif state=='invalid':
                self.assertEqual(reasons['invalid-status-axes']['rows'],1)
            else:
                self.assertNotIn('notComparedByReasonV1',summary)
            if tag=='conflicting':
                first=reasons[expected]['first']
                self.assertEqual(first['capture']['line'],1)
                self.assertEqual(first['conflict']['line'],2)
        mixed=make('mixed-reasons',[(name,selected([True]*6)*2+different*3)])
        summary=intake_receipt(mixed,neptune_status=True,capture_volume=True)['neptuneStatusIntakeV1']['processorInputsV1']
        reasons=summary['notComparedByReasonV1']
        self.assertEqual({k:v['rows'] for k,v in reasons.items()},{'invalid-status-axes':2,'no-capture-carrier':3})
        self.assertEqual(reasons['no-capture-carrier']['first']['status']['line'],3)
        self.assertNotIn('capture',reasons['no-capture-carrier']['first'])
        no_axes=json.loads(old_imu)
        del no_axes['dps'],no_axes['g']
        for reason,raw in [('invalid-axes',imu(g=True)),('only-after-start',imu(t=241)),
                           ('key-without-axes',json.dumps(no_axes).encode()+bytes([10]))]:
            archive=make('reason-'+reason,[(name,selected(axes)),(capture,imu(rawGeneration=8)+raw)])
            review=intake_receipt(archive,neptune_status=True,capture_volume=True)['neptuneStatusIntakeV1']
            first=review['processorInputsV1']['notComparedByReasonV1'][reason]['first']
            self.assertEqual(first['capture']['line'],2)
            self.assertEqual(first['capture']['rawLineSha256'],hashlib.sha256(raw).hexdigest())
        for tag,entries,state in [('none',[],'no-capture-carrier'),
               ('no-axes',[(capture,json.dumps(no_axes).encode()+bytes([10]))],'key-without-axes'),
               ('duplicate',[(capture,old_imu),(capture.upper(),old_imu)],'partial')]:
            current=make('extra-'+tag,[(name,line()),*entries])
            result=intake_receipt(current,neptune_status=True,capture_volume=True)
            match=result['neptuneStatusIntakeV1']['members'][name]['exportWriterGroups'][0]['processorImuMatchV1']
            self.assertEqual(match['state'],state,tag)
        good=line(neptunePairGateV1='no-processor-result',neptuneProcessorPathV1='session-reset')
        for tag,bad in [('admitted',line(neptunePairGateV1='admitted')),
                        ('processed',line(neptunePairGateV1='no-processor-result',neptuneProcessorPathV1='processed')),
                        ('unknown',line(neptunePairGateV1='private-gate')),
                        ('orphan',line(neptuneProcessorPathV1='reused'))]:
            report=intake_receipt(make('contradiction-'+tag,[(name,bad)]),neptune_status=True)
            draft=broadcast_summary(report)
            self.assertEqual(draft['state'],'draft')
            self.assertNotIn('处理器未就绪',draft['message'],tag)
            self.assertNotIn('private',json.dumps(report))
            report=intake_receipt(make('fallback-'+tag,[(name,bad+good)]),neptune_status=True)
            self.assertIn(name+' 第 2 行',broadcast_summary(report)['message'])
            group=report['neptuneStatusIntakeV1']['members'][name]['exportWriterGroups'][0]
            self.assertEqual(group['first']['line'],1)
            self.assertEqual(group['processorWitnessV1']['rawLineSha256'],hashlib.sha256(good).hexdigest())
        for tag,flags,expected in [
                ('active',dict(motionEnabled=True,motionTriggered=True,hostAlive=False),
                 ('on','on','off','unreported')),
                ('inactive',dict(motionEnabled=False,motionTriggered=False,hostAlive=True,
                                 gyroHostBindingV1='handle-and-run'),('off','off','on','handle-and-run')),
                ('invalid',dict(motionEnabled=1,motionTriggered='private-field',hostAlive=None,
                                gyroHostBindingV1='private-binding'),('unknown','unknown','unknown','invalid')),
                ('inconsistent',dict(hostAlive=False,gyroHostBindingV1='handle-and-run'),
                 ('unknown','unknown','off','conflict'))]:
            prior_row=line(motionEnabled=False,hostAlive=True)
            chosen=line(**flags,neptunePairGateV1='no-processor-result',neptuneProcessorPathV1='session-reset',
                        outputNeutralPlanV1='deck-ui')
            now=make('ctx-'+tag,[(name,prior_row+chosen+line(motionEnabled=True))])
            prior=make('ctx-prior-'+tag,[(name,prior_row)])
            report=intake_receipt(now,previous=prior,neptune_status=True)
            group=report['neptuneStatusIntakeV1']['members'][name]['exportWriterGroups'][0]
            ctx=group['processorContextV1']
            self.assertEqual(tuple(ctx[k] for k in ('motionEnabled','motionTriggered','hostAlive','hostBinding')),expected)
            self.assertEqual(ctx['processorPath'],'session-reset')
            self.assertEqual(ctx['neutralPlan'],'deck-ui')
            plans=report['neptuneStatusIntakeV1']['members'][name]['exportWriterFieldsV1']['outputNeutralPlanV1']
            self.assertEqual(plans['plansByRegionV1'],{'matched-prefix':{'unreported':1},
                                                      'outside-prefix':{'deck-ui':1,'unreported':1}})
            self.assertEqual(group['processorWitnessV1']['line'],2)
            self.assertNotIn('private',json.dumps(report))
            message=broadcast_summary(report)['message']
            self.assertNotIn('退出',message)
            if tag=='active':
                self.assertIn('运动开、触发生效、Host 绑定标志为假',message)
            if tag=='inconsistent':
                self.assertIn('Host 绑定字段冲突',message)
            if tag=='invalid':
                self.assertNotIn('运动关',message)
        for tag,mode,resolved,pressed,active,state in [
                ('hold','off',True,False,True,'hold-unpressed-conflict'),
                ('inverse','on',True,True,True,'inverse-pressed-conflict'),
                ('unresolved','off',False,False,True,'unresolved-active-conflict'),
                ('toggle','toggle',True,False,True,'triggered'),
                ('on','on',True,False,True,'triggered'),
                ('blocked','on',True,False,False,'not-triggered')]:
            raw=line(mode=mode,trigger='private-button',triggerResolved=resolved,
                     triggerPressed=pressed,motionTriggered=active)
            report=intake_receipt(make('trigger-'+tag,[(name,raw)]),neptune_status=True)
            ctx=report['neptuneStatusIntakeV1']['members'][name]['exportWriterGroups'][0]['processorContextV1']
            self.assertEqual(ctx['triggerObservation'],state)
            self.assertNotIn('private-button',json.dumps(report))
            message=broadcast_summary(report)['message']
            self.assertIn('处理器未就绪',message)
            self.assertEqual('触发字段冲突' in message,state.endswith('-conflict'))
            self.assertEqual('触发生效' in message,state=='triggered')
        for gate,active,expected,label in [
                ('steam-controlled',False,'reported','Steam 接管本地触发'),
                ('action-disabled',False,'reported','本地动作关闭'),
                ('unresolved',False,'conflict','触发字段冲突'),
                ('inverse',True,'reported','触发生效'),
                ('toggle',True,'conflict','触发字段冲突'),
                ('hold',False,'conflict','触发字段冲突'),
                ('action-disabled',True,'conflict','触发字段冲突'),
                ('private-gate',False,'invalid','触发分支未核实')]:
            raw=line(mode='on',triggerResolved=True,triggerPressed=False,motionTriggered=active,
                     motionTriggerGateV1=gate)
            report=intake_receipt(make('gate-'+gate+str(active),[(name,raw)]),neptune_status=True)
            fields=report['neptuneStatusIntakeV1']['members'][name]['exportWriterFieldsV1']
            self.assertEqual(fields['motionTriggerGateV1']['counts'],{expected:1})
            self.assertIn(label,broadcast_summary(report)['message'])
            self.assertNotIn('private',json.dumps(report))
        old=line()+line(processorReady=True)
        earlier=make('prior',[(name,line()),(name+'.prev',old)])
        conflict=line(neptunePairGateV1='admitted')
        for tag,tail in [('only-conflict',b''),('later-valid',good)]:
            archive=make('rolled-gate-'+tag,[(name+'.1',old+conflict+tail)])
            report=intake_receipt(archive,previous=earlier,neptune_status=True)
            group=next(g for g in report['neptuneStatusIntakeV1']['members'][name+'.1']['exportWriterGroups']
                       if g['processorReadiness']=='not-ready')
            self.assertEqual(group['firstOutsidePrefixV1']['line'],3)
            message=broadcast_summary(report)['message']
            self.assertEqual('处理器未就绪' in message,bool(tail))
            if tail:
                self.assertIn(name+'.1 第 4 行',message)
                self.assertEqual(group['processorWitnessV1']['byteOffset'],len(old+conflict))
        for tag,target,tail,expected in [('same',name+'.1',b'',False),('more',name,line(),True),
                                         ('other',name+'.previous',foreign,False),
                                         ('partial',name,line()[:-1],False)]:
            current=make('rolled-'+tag,[(target,old+tail),('extra.txt',b'fresh')])
            receipt=intake_receipt(current,previous=earlier,neptune_status=True)
            message=broadcast_summary(receipt)['message']
            self.assertEqual('处理器未就绪' in message,expected)
            entry=receipt['neptuneStatusIntakeV1']['members'][target]
            self.assertEqual(entry['matchedPrefixBytes'],len(old))
            selected=next(g for g in entry['exportWriterGroups'] if g['processorReadiness']=='not-ready')
            self.assertEqual(selected['first']['line'],1)
            if expected:
                self.assertIn(target+' 第 3 行',message)
                self.assertEqual(selected['firstOutsidePrefixV1']['byteOffset'],len(old))
                self.assertEqual(selected['firstOutsidePrefixV1']['rawLineSha256'],hashlib.sha256(tail).hexdigest())
            else:
                self.assertNotIn('firstOutsidePrefixV1',selected)
        for tag,entries in [('foreign',[(name,foreign)]),('alias',[(name,line()),(name.upper(),line())]),
                            ('tail',[(name,line()[:-1])]),('absent',[])]:
            receipt=intake_receipt(make(tag,entries),neptune_status=True)
            self.assertNotIn('处理器未就绪',broadcast_summary(receipt)['message'])
        for sha,operation in [('f'*64,op),(r['zipSha256'],dict(op,writerProcessCreation100ns='1'))]:
            with patch('measure_log_zip_delta.measure_snapshot',return_value=dict(archiveSha256=sha,reportedExport=operation)):
                mismatch=intake_receipt(path,neptune_status=True)
            self.assertEqual(broadcast_summary(mismatch)['state'],'withheld-unverified')

    def test_router_neptune_oem_queue_keys_require_same_writer_and_generation(self):
        from route_log_field_returns import intake_receipt,_DeckQueueJoin
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        detail='native-detail.log'
        native='native-lifecycle.log'
        def row(seq,queued=False,**extra):
            value=dict(event='oem-producer-edge',source='neptune-hid',pid=37,sourceGeneration=6,sequence=seq,
                       writerProcessCreation100ns=op['writerProcessCreation100ns'],mask='private-mask',
                       status='queued' if queued else 'cancelled',
                       reason='state-transition' if queued else 'source-rule-recording-or-exit-cancel')
            if queued:
                value.update(ruleEpoch=7,capturedAt=88)
            return json.dumps(dict(value,**extra)).encode()+b'\n'
        def make(tag,members,**metadata):
            return self.make_zip('queue-cancel-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op,**metadata))),*members])
        queued=row(1,True)
        prior=make('prior',[(detail,queued)])
        files=[(native,row(1,ruleEpoch=7,capturedAt=88)+row(2)+row(3)+row(4,capturedAt=87)+row(5)+row(6)+row(7)+row(8)),
               (detail+'.prev',queued+row(2,True)+row(3,True,sourceGeneration=5)+row(4,True)+row(5,True)+
                row(6,True,writerProcessCreation100ns='99')+row(7,True,pid=38)+row(8,True,ruleEpoch=True)),
               (detail,row(5,True))]
        def view(path):
            return intake_receipt(path,previous=prior,neptune_status=True)['neptuneSourceIntakeV1']['oemQueueJoinV1']
        path=make('paired',files)
        result=view(path)
        self.assertNotIn('private-mask',json.dumps(result))
        self.assertEqual({k:v['sequences'] for k,v in result['groups'].items()},
            {'same-receipt':1,'same-key-only':1,'generation-conflict':1,'receipt-conflict':1,
             'ambiguous':1,'no-retained-queue-key':2,'invalid-context':1})
        first=result['groups']['same-receipt']['first']['queued']
        self.assertEqual((first['region'],first['member'],first['rawLineSha256']),
                         ('prefix',detail+'.prev',hashlib.sha256(queued).hexdigest()))
        self.assertFalse(view(make('missing',files[:1]))['detailListed'])
        self.assertEqual(result['detailCoverageV1']['exportGate'],'unverified')
        self.assertEqual(result['detailCoverageV1']['members'][detail+'.prev']['matchedPrefixBytes'],len(queued))
        schema=dict(schemaVersion=1,evidenceScope='discovery-before-snapshot-not-packed-byte-proof',files=[])
        for tag,extra,enabled,expected,gate in [
                ('off',[],False,'missing-carrier','off'),
                ('off-retained',[(detail,queued)],False,'reviewed','off'),
                ('empty',[(detail,b'')],True,'empty-carrier','disagrees'),
                ('bad-flag',[(detail,b'{}\n')],0,'reviewed','unverified'),
                ('collision',[(detail,queued),(detail.upper(),queued)],True,'partial','disagrees'),
                ('alias',[(detail.upper(),queued)],False,'partial','off')]:
            info=view(make('coverage-'+tag,files[:1]+extra,detailEnabled=enabled,**schema))
            context=info['detailCoverageV1']
            self.assertEqual((context['state'],context['exportGate']),(expected,gate),tag)
            if tag in ('alias','collision'):
                self.assertEqual(context['members'][detail]['state'],'ambiguous-member')
                self.assertNotIn('groups',info)
            if tag=='off-retained':
                self.assertEqual(info['groups']['same-receipt']['sequences'],1)
        skipped=view(make('skip',[(native,row(1)+b'{'),(detail,queued)]))
        self.assertEqual(skipped['detailCoverageV1']['state'],'not-scanned')
        self.assertEqual(skipped['state'],'partial')
        self.assertEqual(result['queueRangeV1']['maximum']['sequence'],4)
        self.assertEqual(result['queueRangeV1']['minimum']['region'],'prefix')
        self.assertEqual(result['groups']['no-retained-queue-key']['vsQueueRangeV1']['above-maximum']['sequences'],2)
        def refused(seq):
            return row(seq,status='refused',reason='receipt-queue-full')
        bounds=view(make('bounds',[(native,row(1)+row(4)+row(7)+row(8)+refused(8)+row(9)+refused(9)),
                                 (detail,row(6,True)+row(3,True)+row(9,True)+row(10,True,pid=38))]))
        window=bounds['queueRangeV1']
        self.assertEqual((window['minimum']['sequence'],window['maximum']['sequence'],window['sequences']),(3,6,2))
        self.assertEqual(window['minimum']['rawLineSha256'],hashlib.sha256(row(3,True)).hexdigest())
        self.assertEqual(bounds['groups']['refusal-conflict']['sequences'],2)
        def gate_row(seq,gate,**extra):
            return row(seq,ruleEpoch=7,capturedAt=88,oemCancelGateV1=gate,**extra)
        cancel=(gate_row(1,'power-range-retired')+gate_row(2,['private-gate'])+
                gate_row(3,'recording-active')+gate_row(4,'power-range-retired',reason='power-range-retired')+
                row(5,oemCancelGateV1='exit-requested')+row(6))
        joined=view(make('gate-pairs',[(native,cancel),(detail,b''.join(row(i,True) for i in range(1,7)))]))
        self.assertNotIn('private-gate',json.dumps(joined))
        self.assertEqual(joined['groups']['same-receipt']['sequences'],2)
        self.assertEqual(joined['groups']['gate-conflict']['first']['sequence'],1)
        self.assertEqual(joined['groups']['invalid-gate']['first']['sequence'],2)
        self.assertEqual(joined['groups']['invalid-context']['first']['sequence'],5)
        self.assertEqual(joined['groups']['same-key-only']['first']['cancelled']['cancelGateV1'],'unreported')
        self.assertEqual(joined['groups']['same-receipt']['byGateV1'],{'recording-active':1,'power-range-retired':1})
        missing=bounds['groups']['no-retained-queue-key']['vsQueueRangeV1']
        self.assertEqual({k:v['first']['sequence'] for k,v in missing.items()},
                         {'below-minimum':1,'between-extrema':4,'above-maximum':7})
        absent=view(make('no-detail',[(native,row(1))]))
        self.assertNotIn('queueRangeV1',absent)
        self.assertIn('no-qualified-queue',absent['groups']['no-retained-queue-key']['vsQueueRangeV1'])
        partial=view(make('partial',files+[(detail+'.1',b'{')]))
        self.assertEqual(partial['detailCoverageV1']['members'][detail+'.1']['unterminatedTailBytes'],1)
        self.assertEqual(partial['state'],'partial')
        self.assertNotIn('groups',partial)
        self.assertNotIn('queueRangeV1',partial)
        with patch('route_log_field_returns._DeckQueueJoin',side_effect=lambda:_DeckQueueJoin(limit=2)):
            self.assertEqual(view(path)['state'],'index-limit')

    def test_router_neptune_withdrawals_are_not_cancelled_receipt_counts(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        base=dict(event='oem-producer-edge',source='neptune-hid',pid=37,
                  writerProcessCreation100ns=op['writerProcessCreation100ns'],status='cancelled',
                  reason='source-withdrawn',sourceGeneration=9)
        def row(**changes):
            return json.dumps(dict(base,**changes)).encode()+b'\r\n'
        def make(tag,member,data):
            return self.make_zip('deck-cancel-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(member,data)])
        power=dict(base,reason='power-range-retired',sequence=7)
        del power['sourceGeneration']
        lines=[row(cancelledReceipts=0),row(cancelledReceipts=0),row(cancelledReceipts=2),
               row(cancelledReceipts=256),row(cancelledReceipts=3),row(),row(cancelledReceipts=True),
               row(cancelledReceipts=257),row(cancelledReceipts=0,sequence=1),row(cancelledReceipts=1,pid=38),
               row(reason='source-rule-recording-or-exit-cancel',sequence=5),
               json.dumps(power).encode()+b'\n',row(reason='power-range-retired',sequence=False),
               row(reason='private-value'),row(source='other'),row(status='queued')]
        old=make('old',name+'.1',lines[0])
        path=make('new',name,b''.join(lines))
        receipt=intake_receipt(path,previous=old,neptune_status=True)
        view=receipt['neptuneSourceIntakeV1']
        self.assertEqual(view['writerCoverageV1'],'no-writer-admission')
        groups=view['members'][name]['neptuneCancellationsV1']
        self.assertEqual(sum(g['rows'] for g in groups),14)
        self.assertNotIn('private-value',json.dumps(view))
        self.assertEqual([g['first']['line'] for g in groups if g['region']=='prefix'],[1])
        own={g['cancellationState']:g for g in groups if g['region']=='outside-prefix' and g['reportedWriter']=='export-writer'}
        self.assertEqual(own['withdrawal-zero']['first']['cancelledReceipts'],0)
        self.assertEqual(own['withdrawal-positive']['rows'],3)
        largest=own['withdrawal-positive']['largest']
        self.assertEqual((largest['line'],largest['cancelledReceipts'],largest['rawLineSha256']),
                         (4,256,hashlib.sha256(lines[3]).hexdigest()))
        self.assertEqual(own['invalid-withdrawal']['rows'],3)
        self.assertNotIn('largest',own['withdrawal-count-unknown'])
        self.assertEqual(own['power-range-retired']['first']['sequence'],7)
        self.assertNotIn('sourceGeneration',own['power-range-retired']['first'])
        self.assertEqual(own['source-rule-recording-or-exit-cancel']['first']['sequence'],5)
        self.assertEqual(own['invalid-receipt']['rows'],1)
        self.assertEqual(own['power-range-retired']['cancelGateV1'],'unreported')
        self.assertEqual(own['withdrawal-zero']['cancelGateV1'],'not-applicable')
        def cancelled(gate,**changes):
            info=dict(reason='source-rule-recording-or-exit-cancel',sequence=7,ruleEpoch=0,
                      capturedAt=1<<34,oemCancelGateV1=gate)
            return row(**dict(info,**changes))
        gates=['source-not-current','rule-epoch-changed','exit-requested','recording-active']
        data=b''.join(cancelled(g) for g in gates)+cancelled('power-range-retired',reason='power-range-retired')
        data+=cancelled('power-range-retired')+cancelled(['private-value'])+cancelled(gates[0],ruleEpoch=True)
        data+=cancelled(gates[1],capturedAt=1<<64)
        parsed=intake_receipt(make('gates',name,data),neptune_status=True)['neptuneSourceIntakeV1']
        by_gate={g['cancelGateV1']:g for g in parsed['members'][name]['neptuneCancellationsV1']}
        self.assertEqual(set(by_gate),set(gates)|{'power-range-retired','conflict','invalid','invalid-context'})
        self.assertEqual(by_gate['invalid-context']['rows'],2)
        self.assertNotIn('ruleEpoch',by_gate['conflict']['first'])
        self.assertEqual(by_gate['recording-active']['first']['capturedAt'],1<<34)
        self.assertEqual(by_gate['source-not-current']['first']['ruleEpoch'],0)
        self.assertNotIn('private-value',json.dumps(parsed))
        only=make('withdraw-only',name,lines[0])
        self.assertEqual(intake_receipt(only,neptune_status=True)['neptuneSourceIntakeV1']['cancelGateCoverageV1'],
                         'no-writer-receipt-cancellation')
        contract=dict(file=name,event='oem-producer-edge',source='neptune-hid',status='cancelled',
                      writer=['pid','writerProcessCreation100ns'],receipt=['sourceGeneration','sequence','ruleEpoch','capturedAt'],
                      gateOrder=['power-range-retired',*gates],withdrawalIsReceipt=False,physicalLossProven=False)
        for i,mutation in enumerate([{},dict(gateOrder=contract['gateOrder'][::-1]),dict(withdrawalIsReceipt=0),
                                       dict(physicalLossProven=True),dict(writer=['pid'])]):
            doc=json.dumps(dict(neptuneMotionV1=dict(oemCancelGateV1=dict(contract,**mutation))))
            guide=make('guide-'+str(i),'AI-READING-GUIDE.json',doc)
            meta=intake_receipt(guide,neptune_status=True)['neptuneGuideV1']
            self.assertEqual(meta['cancelGateContractV1'],'incompatible' if mutation else 'recognized')
            self.assertEqual(meta['guideState'],'no-input-contract')
        self.assertEqual(broadcast_summary(receipt,brief=True),broadcast_summary(intake_receipt(path),brief=True))

    def test_router_neptune_source_receipts_are_not_motion_delivery(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        from measure_log_zip_delta import measure_snapshot
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        base=dict(event='gamepad-physical-source-admission',pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                  sourceKind='neptune-hid',sourceMask=0,sourceSlot=-1,generation=41,policy='deck-physical-hid-no-xinput')
        read=dict(readSequence=1,sourceTick=20,powerGeneration=7,rawGeneration=8,topology=9,identity=10,
                  motionObserved=True,motionSequence=0,private='private-value')
        first=dict(base,neptuneSourceReadV1=read)
        rows=[base,first,dict(first,pid=38),dict(first,writerProcessCreation100ns='123'),
              dict(first,sourceMask=False),dict(first,sourceKind='msi-dinput'),
              dict(base,neptuneSourceReadV1=dict(read,motionObserved=False,motionSequence=None)),
              dict(base,neptuneSourceReadV1=dict(read,motionObserved=False)),
              dict(base,neptuneSourceReadV1=dict(read,motionSequence=True)),
              dict(base,neptuneSourceReadV1=dict(read,identity=1<<32)),
              dict(base,neptuneSourceReadV1=dict(read,readSequence=11,motionSequence=4294967295))]
        raw=[json.dumps(row).encode()+b'\r\n' for row in rows]
        def make(tag,files):
            return self.make_zip('deck-source-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*files])
        path=make('full',[(name,b''.join(raw)),(name+'.prev',raw[1]+b'{'),('decky-sidebar.log',b'{}\n')])
        plain=intake_receipt(path)
        self.assertNotIn('neptuneSourceIntakeV1',plain)
        with patch('measure_log_zip_delta.measure_snapshot',wraps=measure_snapshot) as measure:
            r=intake_receipt(path,neptune_status=True,menu_evidence=True)
            self.assertEqual(measure.call_count,2)
        view=r['neptuneSourceIntakeV1']
        self.assertEqual(view['state'],'partial')
        self.assertEqual(view['members'][name+'.prev']['unterminatedTailBytes'],1)
        self.assertEqual(view['writerCoverageV1'],'partial')
        self.assertNotIn('private-value',json.dumps(view))
        self.assertEqual(broadcast_summary(r,brief=True),broadcast_summary(plain,brief=True))
        groups={(g['reportedWriter'],g['readState']):g for g in view['members'][name]['groups']}
        self.assertEqual(sum(g['rows'] for g in groups.values()),10)
        self.assertEqual(groups['export-writer','invalid-read']['rows'],3)
        self.assertEqual(groups['export-writer','invalid-envelope']['rows'],1)
        self.assertEqual(groups['same-pid-other-birth','motion-observed']['rows'],1)
        self.assertIsNone(groups['export-writer','no-motion-observed']['first']['read']['motionSequence'])
        cell=groups['export-writer','motion-observed']
        self.assertEqual(cell['first']['read']['motionSequence'],0)
        self.assertEqual(cell['last']['read']['motionSequence'],4294967295)
        self.assertEqual(cell['last']['rawLineSha256'],hashlib.sha256(raw[-1]).hexdigest())
        prefix=raw[1]*2
        prior=make('prior',[(name,raw[1]),(name+'.prev',prefix),(name+'.1',prefix)])
        current=make('rotated',[(name+'.previous',prefix+raw[-1]),(name,raw[1])])
        compared=intake_receipt(current,previous=prior,neptune_status=True,menu_evidence=True)
        source=compared['neptuneSourceIntakeV1']
        self.assertEqual(source['writerCoverageV1'],'reported')
        active=source['members'][name]
        self.assertEqual(active['matchedPrefixBytes'],len(raw[1]))
        self.assertEqual([g['region'] for g in active['groups']],['prefix'])
        rotated=source['members'][name+'.previous']
        self.assertEqual(rotated['matchedPrefixBytes'],len(prefix))
        regions={g['region']:g for g in rotated['groups']}
        self.assertEqual(regions['prefix']['rows'],2)
        self.assertEqual(regions['prefix']['last']['line'],2)
        self.assertEqual(regions['outside-prefix']['rows'],1)
        locator=regions['outside-prefix']['first']
        self.assertEqual((locator['line'],locator['byteOffset'],locator['rawLineSha256']),
                         (3,len(prefix),hashlib.sha256(raw[-1]).hexdigest()))
        self.assertEqual(compared['menuEvidenceV1'],intake_receipt(current,menu_evidence=True)['menuEvidenceV1'])
        tail=make('tail-prior',[(name,raw[1][:-1])])
        unmatched=intake_receipt(current,previous=tail,neptune_status=True)['neptuneSourceIntakeV1']
        for member in unmatched['members'].values():
            self.assertEqual(member['matchedPrefixBytes'],0)
            self.assertEqual([g['region'] for g in member['groups']],['outside-prefix'])
        duplicate=intake_receipt(path,previous=path,neptune_status=True)['neptuneSourceIntakeV1']
        self.assertEqual(duplicate['writerCoverageV1'],'partial')
        self.assertEqual(duplicate['members'][name+'.prev']['matchedPrefixBytes'],len(raw[1])+1)
        self.assertEqual(duplicate['members'][name+'.prev']['groups'][0]['region'],'prefix')
        capture='input-capture.jsonl'
        def imu(**kw):
            row=dict(kind='controller-family-imu',family='neptune-hid',writerPid=37,
                     writerProcessCreation100ns=op['writerProcessCreation100ns'],powerGeneration=7,
                     rawGeneration=8,capturedAt=20,t=240,sampleAgeMs=1,neptuneRevSeqV1=[41,0])
            return json.dumps(dict(row,**kw)).encode()+b'\n'
        baseline=make('imu-base',[(capture,imu())])
        def joined(tag,files):
            z=make('imu-'+tag,[(name,b''.join(raw)),*files])
            r=intake_receipt(z,previous=baseline,neptune_status=True,capture_volume=True)
            groups=r['neptuneSourceIntakeV1']['members'][name]['groups']
            for g in groups:
                if (g['reportedWriter'],g['readState'])!=('export-writer','motion-observed'):
                    self.assertNotIn('imuKeyV1',g['first'])
            match,=[g for g in groups if 'imuKeyV1' in g['first']]
            return match['first']['imuKeyV1'],match['last']['imuKeyV1']
        self.assertNotIn('imuKeyV1',cell['first'])
        exact,late=joined('exact',[(capture+'.prev',imu()),(capture,imu(t=241)+imu(t=242,neptuneRevSeqV1=[41,4294967295]))])
        self.assertEqual(exact['state'],'exact-through-start')
        self.assertEqual((exact['first']['member'],exact['first']['region']),(capture+'.prev','prefix'))
        self.assertEqual(exact['first']['rawLineSha256'],hashlib.sha256(imu()).hexdigest())
        self.assertEqual(exact['after']['line'],1)
        self.assertEqual((late['state'],late['after']['line']),('only-after-start',2))
        wrong=b''.join([imu(writerPid=38),imu(writerProcessCreation100ns='123'),imu(powerGeneration=8),
                        imu(rawGeneration=9),imu(capturedAt=21),imu(neptuneRevSeqV1=[42,0]),
                        imu(neptuneRevSeqV1=[41,1]),imu(neptuneCopiesV1=True)])
        for tag,files,state in [('miss',[(capture,wrong)],'no-retained-key'),('none',[],'no-capture-carrier'),
                                ('empty',[(capture,b'')],'empty-capture-carrier'),
                                ('damage',[(capture,imu()+b'{')],'partial')]:
            self.assertEqual(joined(tag,files)[0]['state'],state)
        for tag,files,state in [('empty',[(name,b'')],'empty-carrier'),('missing',[],'missing-carrier'),
                                ('alias',[(name.upper(),raw[1])],'partial')]:
            result=intake_receipt(make(tag,files),neptune_status=True)
            self.assertEqual(result['neptuneSourceIntakeV1']['state'],state)

    def test_router_menu_shortcut_transport_is_not_visibility(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='native-lifecycle.log'
        base=dict(event='shortcut-frontend-button',pid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                  button=5,ok=True,reason='steam-native-button-sent',signal='steam-native-button',
                  persistent=False,keyDelivered=True,runtimeAccepted=True,menuStateChanged=True,menuBefore=0,menuAfter=2)
        rows=[base,dict(base,menuBefore=2,menuAfter=0),dict(base,button=1,menuAfter=1),
              dict(base,runtimeAccepted=False,reason='steam-qam-delivered-unconfirmed'),
              dict(base,button=True),dict(base,button=3),dict(base,reason='private-reason'),
              dict(base,keyDelivered=1),dict(base,pid=38),dict(base,phase='queued'),
              dict(base,ok=False,reason='steam-menu-result-uncertain',mutated=True,keyDelivered=False),
              dict(base,menuBefore=True),dict(base,menuStateChanged=False)]
        raw=[json.dumps(r).encode()+b'\n' for r in rows]
        path=self.make_zip('menu-shortcuts',[(EXPORT_MANIFEST_NAME,manifest),
            ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name,b''.join(raw))])
        v=intake_receipt(path,menu_evidence=True)['menuEvidenceV1']['members'][name]
        self.assertNotIn('screenByWriterV1',v)
        view=v['steamShortcutV1']
        self.assertFalse(view['menuVisibilityProven'])
        self.assertNotIn('private-reason',json.dumps(view))
        groups={(g['reportedWriter'],g['button']):g for g in view['groups']}
        quick=groups['export-writer','quick-access']
        self.assertEqual(quick['outcomes'],{'reported-runtime-accepted':4,'delivered-unconfirmed':1,
                         'unqualified':3,'result-uncertain':1})
        self.assertEqual(quick['reportedTransition'],{'to-target':1,'from-target-to-closed':1,
                         'unqualified':2})
        self.assertEqual(quick['firstByOutcome']['delivered-unconfirmed']['rawLineSha256'],hashlib.sha256(raw[3]).hexdigest())
        self.assertEqual(groups['other-writer','quick-access']['rows'],1)
        self.assertEqual(groups['export-writer','main']['rows'],1)
        self.assertEqual(sum(g['rows'] for g in groups.values()),11)
        refused={k:base[k] for k in ('pid','event','button','writerProcessCreation100ns','persistent')}
        controls=[dict(refused,ok=False,reason='action-queue-unavailable'),
                  dict(refused,ok=False,reason='input-power-gate'),
                  dict(refused,ok=False,reason='input-power-gate',keyDelivered=True),
                  dict(refused,ok=False,signal='steam-native-button',reason='steam-menu-unavailable',mutated=False),
                  dict(base,runtimeAccepted=0,reason='steam-qam-delivered-unconfirmed'),
                  dict(base,runtimeAccepted=False,reason='steam-main-delivered-unconfirmed')]
        data=b''.join(json.dumps(r).encode()+b'\n' for r in controls)
        other=self.make_zip('menu-refused',[(EXPORT_MANIFEST_NAME,manifest),
            ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(name+'.1',data)])
        volume=intake_receipt(other,menu_evidence=True)['menuEvidenceV1']['members'][name+'.1']
        group,=volume['steamShortcutV1']['groups']
        self.assertEqual(group['outcomes'],{'action-queue-unavailable':1,'input-power-gate':1,
                                           'unavailable':1,'unqualified':3})
        self.assertFalse(group['reportedTransition'])

    def test_router_menu_evidence_keeps_writer_and_carrier_boundaries(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        def raw(**kw):
            return json.dumps(dict(writerProcessCreation100ns=op['writerProcessCreation100ns'],
                                   note='private-data',**kw)).encode()+b'\r\n'
        native='native-lifecycle.log'
        sidebar='decky-sidebar.log'
        edge=raw(pid=37,event='oem-shortcut-edge-delivery',source='recorded-mouse-edge',keyUp=True)
        base=dict(event='screen-standalone-special',pid=37,generation=1,requestId=5,action=2,virtual=False,signal='none')
        queued=raw(**base,phase='queued',queueAccepted=True)
        done=raw(**base,phase='completed',status='accepted')
        probe=raw(processPid=38,pid=37,diagnosticSchema=2,event='connection-check',
                  scope='steam-menu-completion',source='ymcc-quick-access',attempted=True,connectionRequested=False)
        path=self.make_zip('menu-check',[(EXPORT_MANIFEST_NAME,manifest),
            ('log-export-availability.json',json.dumps(dict(exportOperation=op))),
            (native,edge+queued+done.rstrip()),(native+'.1',done),(sidebar,probe),
            (sidebar+'.prev',probe),(sidebar.upper()+'.PREV',probe)])
        plain=intake_receipt(path)
        self.assertNotIn('menuEvidenceV1',plain)
        receipt=intake_receipt(path,menu_evidence=True)
        self.assertEqual(broadcast_summary(receipt,brief=True),broadcast_summary(plain,brief=True))
        evidence=receipt['menuEvidenceV1']
        self.assertEqual(evidence['state'],'partial')
        coverage=evidence['writerCoverageV1']
        self.assertEqual(coverage['shortcutEdgeVolumeV1']['state'],'export-writer-observed')
        self.assertEqual(coverage['shortcutEdgeVolumeV1']['coverage'],'partial')
        self.assertEqual(coverage['menuConnectionChecksV1']['state'],'partial')
        self.assertEqual(coverage['menuConnectionChecksV1']['byMember'][sidebar],{'other-writer':1})
        self.assertEqual(coverage['screenByWriterV1']['byMember'][native],{'export-writer':1})
        self.assertEqual(coverage['steamShortcutV1']['state'],'partial')
        self.assertNotIn('private-data',json.dumps(evidence))
        members=evidence['members']
        self.assertEqual(members[sidebar+'.prev']['state'],'ambiguous')
        self.assertEqual(members[sidebar]['menuConnectionChecksV1']['groups'][0]['reportedWriter'],'other-writer')
        ref=members[native]['shortcutEdgeVolumeV1']['groups'][0]['first']
        self.assertEqual(ref['rawLineSha256'],hashlib.sha256(edge).hexdigest())
        for name,state in [(native,'accepted-queue-only'),(native+'.1','terminal-only')]:
            self.assertEqual(members[name]['screenByWriterV1']['export-writer']['requestsByState'],{state:1})
        cmd=[sys.executable,'-B',str(Path(__file__).with_name('route_log_field_returns.py')),
             '--intake',str(path),'--menu-evidence']
        child=self.run_cli(cmd,capture_output=True)
        self.assertEqual(child.returncode,0,child.stderr)
        self.assertEqual(json.loads(child.stdout)['menuEvidenceV1'],evidence)
        with patch('measure_log_zip_delta.measure_snapshot',return_value=dict(archiveSha256='f'*64,reportedExport=op)):
            rejected=intake_receipt(path,menu_evidence=True)
            self.assertEqual(broadcast_summary(rejected,brief=True)['state'],'withheld-unverified')
        overflow=self.make_zip('menu-limit',[(EXPORT_MANIFEST_NAME,manifest),
            ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(native,queued*8193)])
        full=intake_receipt(overflow,menu_evidence=True)['menuEvidenceV1']
        self.assertEqual(full['state'],'partial')
        self.assertEqual(full['members'][native]['screenIndexLimitV1'],dict(rows=8193,limit=8192))
        self.assertNotIn('screenByWriterV1',full['members'][native])
        self.assertEqual(full['writerCoverageV1']['screenByWriterV1']['state'],'partial')
        self.assertEqual(full['writerCoverageV1']['shortcutEdgeVolumeV1']['state'],'no-selected-rows')
        self.assertEqual(full['writerCoverageV1']['menuConnectionChecksV1']['state'],'missing-carrier')
        for tag,data,expected in [('empty',b'','empty-carrier'),('other',probe,'other-writers-only'),
                                  ('none',b'{}\n','no-selected-rows'),
                                  ('unknown',probe.replace(b'"processPid"',b'"oldPid"'),'writer-unresolved')]:
            case=self.make_zip('menu-coverage-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),(sidebar,data)])
            review=intake_receipt(case,menu_evidence=True)['menuEvidenceV1']['writerCoverageV1']
            self.assertEqual(review['menuConnectionChecksV1']['state'],expected,tag)
            self.assertEqual(review['screenByWriterV1']['state'],'missing-carrier')

    def test_router_capture_notice_batch_conflict_in_prior_prefix(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        name='input-capture.jsonl'
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        def line(dropped,n=1,pid=37):
            return json.dumps(dict(kind='sample-queue-drop',writerPid=pid,
                writerProcessCreation100ns=op['writerProcessCreation100ns'],t=200,dropped=dropped,
                reason='diagnostic-writer-backlog',evictionBatchV1=n)).encode()+b'\n'
        def make(tag,files):
            return self.make_zip('notice-batch-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*files])
        doc=self._router_queue_doc(op)
        doc['inputCaptureQueueEvidence'].update(evictionBatchesV1=dict(affected=1,peakSlots=20),
                                                 evictionsTakenByDrains=20)
        for value,expected in ((20,'allOrdinalsObserved'),(21,'inconsistent')):
            path=self.make_zip('bound-notice-'+str(value),[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(doc)),(name,line(value))])
            result=intake_receipt(path,capture_volume=True)
            batch=result['captureVolumeIntakeV1']['noticeBatchesV1']
            self.assertEqual(batch['state'],expected)
            if value==21:
                self.assertEqual(batch['rows']['peakConflict'],1)
        prior=make('prior',[(name,line(20))])
        for tag,other,blocked in [('same',line(20),False),('different',line(40),True),
                                  ('distinct',line(40,2),False),('foreign',line(40,1,38),False),
                                  ('bad',line(40,True),True)]:
            path=make(tag,[(name+'.prev',line(20)),(name,other+line(30,3))])
            result=intake_receipt(path,previous=prior,capture_volume=True)
            view=result['captureVolumeIntakeV1']['noticeBatchesV1']
            self.assertEqual(view['state'],'inconsistent' if blocked else 'unverifiedSnapshot',tag)
            draft=broadcast_summary(result)
            self.assertEqual(draft['state'],'draft')
            self.assertEqual('\u4e2a\u69fd\u4f4d' in draft['message'],not blocked,tag)
            if tag=='different':
                self.assertEqual(view['rows']['conflict'],1)
                self.assertEqual(view['firstByState']['conflict']['member'],name)
            if tag=='same':
                self.assertEqual(view['rows']['repeated'],1)

        full=b''.join(line(5,n) for n in range(1,1025))
        for i,(left,right) in enumerate(((full,line(20,1)),(line(20,1),full))):
            path=make('overflow-'+str(i),[(name+'.prev',left),(name,right)])
            result=intake_receipt(path,capture_volume=True)
            view=result['captureVolumeIntakeV1']['noticeBatchesV1']
            self.assertEqual(view['rows'],{'indexLimit':1025})
            self.assertFalse(view['firstByState'])
            draft=broadcast_summary(result)
            self.assertEqual(draft['state'],'draft')
            self.assertNotIn('\u4e2a\u69fd\u4f4d',draft['message'])

    def test_router_capture_notices_cover_rotation_not_previous_prefix(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        name='input-capture.jsonl'
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        def make(tag,files):
            return self.make_zip('drop-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*files])
        def line(dropped,**kw):
            row=dict(kind='sample-queue-drop',writerPid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                     reason='diagnostic-writer-backlog',t=200,dropped=dropped)
            return json.dumps(dict(row,**kw)).encode()+b'\r\n'
        prefix=line(900)
        prior=make('prior',[(name,prefix)])
        bad=line(True)+line(0)+line(2**64)+line(99,t=False)+line(88,reason='private')
        foreign=line(901,writerPid=38)+line(902,writerProcessCreation100ns='42')
        tail=line(152)+line(324)+line(324)
        rot=name+'.prev'
        current=make('current',[(rot,prefix+foreign+bad+tail+line(980)[:-2]),(name,line(5))])
        result=intake_receipt(current,previous=prior,capture_volume=True)
        m=result['captureVolumeIntakeV1']['members'][rot]
        notices=m['queueNoticesV1']
        self.assertEqual((notices['qualifiedRows'],notices['invalidRows']),(3,5))
        peak=notices['largest']
        self.assertEqual((peak['line'],peak['dropped'],peak['tickVsExportStart']),(10,324,'before'))
        self.assertEqual(peak['rawLineSha256'],hashlib.sha256(line(324)).hexdigest())
        self.assertEqual(peak['byteOffset'],len(prefix+foreign+bad+line(152)))
        message=broadcast_summary(result)['message']
        self.assertIn(rot+' \u7b2c 10 \u884c',message)
        self.assertIn('324 \u4e2a\u69fd\u4f4d',message)
        self.assertNotIn('private',json.dumps(result))
        self.assertNotIn('980 \u4e2a\u69fd\u4f4d',message)
        for tick,description in [(200,'早于导出开始'),(240,'与导出开始同刻'),(241,'晚于导出开始')]:
            timed=make('tick-'+str(tick),[(rot,line(324,t=tick)),(name,line(5))])
            timed_result=intake_receipt(timed,capture_volume=True)
            self.assertIn('通知时间戳'+description,broadcast_summary(timed_result)['message'])
            self.assertNotIn('通知时间戳',broadcast_summary(timed_result,brief=True)['message'])
        for tag,data in [('same',prefix),('bad',prefix+bad),('foreign',prefix+foreign)]:
            result=intake_receipt(make(tag,[(rot,data)]),previous=prior,capture_volume=True)
            self.assertNotIn('\u4e2a\u69fd\u4f4d',broadcast_summary(result)['message'])

    def test_router_capture_volume_is_optional_writer_bound_and_prefix_safe(self):
        from route_log_field_returns import intake_receipt,broadcast_summary
        name='input-capture.jsonl'
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        def make(tag,files):
            return self.make_zip('capture-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),*files])
        def line(kind,pid=37,t=200,**fields):
            return json.dumps(dict(kind=kind,writerPid=pid,writerProcessCreation100ns=op['writerProcessCreation100ns'],
                                   t=t,secret='private-value',**fields)).encode()+b'\r\n'
        legacy=line('controller-family-imu',family='neptune-hid',powerGeneration=1,rawGeneration=2,
                    capturedAt=190,sampleAgeMs=10)
        keyed=line('controller-family-imu',family='neptune-hid',powerGeneration=1,rawGeneration=2,
                   capturedAt=190,sampleAgeMs=10,neptuneRevSeqV1=[3,0],neptuneCopiesV1=16)
        mixed=make('mixed-imu',[(name,legacy+keyed+legacy)])
        before=make('legacy-imu',[(name,legacy)])
        draft=broadcast_summary(intake_receipt(mixed,previous=before,capture_volume=True))['message']
        self.assertIn('IMU 2',draft)
        self.assertIn('SD IMU 有 1 行缺修订号与序号',draft)
        old=b'\xef\xbb\xbf'+line('sample')
        prior=make('prior',[(name+'.prev',old)])
        imu=line('controller-family-imu',t=241)
        event=line('hc-motion-runtime-admission',t=240,motionAdmissionRouteV1='neptune-snapshot',pairProven=False)
        bad=b'{"kind":"sample","kind":"sample"}\n[]\n'
        tail=b'{"kind":"sample"}'
        suffix=imu+event+line('sample',38)+line('private-kind')+bad+tail
        now=make('now',[(name,old+suffix),(name+'.1',old)])
        self.assertNotIn('captureVolumeIntakeV1',intake_receipt(now,previous=prior))
        r=intake_receipt(now,previous=prior,capture_volume=True)
        members=r['captureVolumeIntakeV1']['members']
        self.assertEqual(members[name+'.1']['inspectedBytes'],0)
        m=members[name]
        self.assertEqual((m['state'],m['matchedPrefixBytes'],m['inspectedBytes']),('partial',len(old),len(suffix)))
        self.assertEqual((m['unclassifiedCompleteBytes'],m['unterminatedTailBytes']),(len(bad),len(tail)))
        groups={g['kind']:g for g in m['groups']}
        self.assertEqual(groups['sample']['reportedWriter'],'other-writer')
        self.assertEqual(groups['hc-motion-runtime-admission']['windowsPairState'],'not-applicable')
        self.assertEqual(groups['controller-family-imu']['tickVsExportStart'],'after')
        ref=groups['controller-family-imu']['first']
        self.assertEqual((ref['byteOffset'],ref['line'],ref['rawLineSha256']),(len(old),2,hashlib.sha256(imu).hexdigest()))
        self.assertNotIn('private',json.dumps(members))
        draft=broadcast_summary(r)['message']
        self.assertIn('IMU 1\u3001\u8fd0\u52a8\u51c6\u5165 1',draft)
        self.assertIn('行时间戳晚于导出开始：IMU 1',draft)
        self.assertIn('与导出开始同刻：运动准入 1',draft)
        timed=make('clock',[(name,old+imu*2+line('sample',t=False)+line('sample',t=240)+
                                  line('sample',38,t=241)+line('sample',t=241)[:-2])])
        review=intake_receipt(timed,previous=prior,capture_volume=True)
        details=broadcast_summary(review)['message']
        self.assertIn('行时间戳晚于导出开始：IMU 2。',details)
        self.assertIn('行时间戳与导出开始同刻：普通采样 1。',details)
        self.assertIn('行时间戳缺失或无效：普通采样 1。',details)
        self.assertNotIn('行时间戳',broadcast_summary(review,brief=True)['message'])
        self.assertNotIn('\u666e\u901a\u91c7\u6837',draft)
        self.assertIn('\u8986\u76d6\u4e0d\u5b8c\u6574',draft)
        for tag,files,state in [('alias',[(name,imu),(name.upper(),imu)],'ambiguous'),('empty',[(name,b'')],'empty')]:
            result=intake_receipt(make(tag,files),capture_volume=True)
            self.assertEqual(result['captureVolumeIntakeV1']['members'][name],dict(state=state))
        command=[sys.executable,'-B',str(Path(__file__).with_name('route_log_field_returns.py')),
                 '--intake',str(now),'--previous-intake',str(prior),'--capture-volume']
        child=subprocess.run(command,capture_output=True)
        self.assertEqual(r['writerHealthComparisonV1']['state'],'same-ordinal-distinct-archives')
        self.assertEqual(child.returncode,1,child.stderr)
        self.assertEqual(json.loads(child.stdout),r)
        single=subprocess.run(command[:5]+['--capture-volume'],capture_output=True)
        self.assertEqual(single.returncode,0,single.stderr)
        self.assertEqual(json.loads(single.stdout),intake_receipt(now,capture_volume=True))

    def test_router_single_intake_physical_prefix_no_second_lane_read(self):
        from route_log_field_returns import intake_receipt
        name='gyro-motion-samples.log'
        other='virtual-gamepad.log'
        def make(tag,n,data,extra=()):
            manifest=self.manifest(str(n),tick=str(200*n))
            op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
            return self.make_zip(tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),
                (name,data),*extra])
        for cut in (256*1024-1,256*1024,256*1024+1):
            prior=b'\xef\xbb\xbf\n'+b'x'*(cut-6)+b'\r\n'
            suffix=b'\ninvalid\npartial'
            first=make('lf-start'+str(cut),1,prior)
            last=make('lf-end'+str(cut),2,b'active\n',[(name+'.1',prior+suffix),(other,prior),
                ('private.log',suffix),('nested/'+name,prior)])
            opened=[]
            original=zipfile.ZipFile.open
            def watch(archive,entry,*args,**kwargs):
                opened.append(getattr(entry,'filename',entry))
                return original(archive,entry,*args,**kwargs)
            with patch.object(zipfile.ZipFile,'open',watch):
                report=intake_receipt(last,previous=first)
            self.assertEqual(opened.count(name),2)
            self.assertEqual(opened.count(name+'.1'),1)
            files=report['evidenceFilesV1']['physicalByMemberV1']
            self.assertEqual(set(files),{name,name+'.1',other})
            self.assertNotIn('previousActiveV1',files[other])
            self.assertEqual(files[name]['previousActiveV1']['state'],'prefix-not-established')
            self.assertEqual(files[name+'.1'],dict(bytes=cut+len(suffix),sha256=hashlib.sha256(prior+suffix).hexdigest(),
                lfCount=4,endsLF=False,previousActiveV1=dict(member=name,state='exact-lf-prefix',
                                                          suffixBytes=len(suffix),suffixLF=2)))
        # One active + three previous rotations, including ties and a split
        # across a CRC block. Unrelated lanes never seed the comparison.
        shorter=b'x\n'
        prior=shorter+b'y'*(256*1024-3)+b'\n'
        complete=prior+b'z\n'
        first=make('lf-family-start',1,shorter,[(name+'.1',prior),(name+'.prev',complete),
                   (name+'.previous',complete),(other,complete)])
        last=make('lf-family-end',2,complete+b'tail',[(name+'.1',complete)])
        opened.clear()
        with patch.object(zipfile.ZipFile,'open',watch):
            report=intake_receipt(last,previous=first)
        self.assertEqual(opened.count(name+'.1'),2)
        files=report['evidenceFilesV1']['physicalByMemberV1']
        for current,extra in [(name,4),(name+'.1',0)]:
            item=files[current]
            self.assertEqual(item['previousActiveV1']['suffixLF'],2)
            hits=item['previousFamilyMatchesV1']
            self.assertEqual([m['member'] for m in hits],[name+'.prev',name+'.previous',name+'.1',name])
            self.assertEqual([m.get('suffixBytes',0) for m in hits],[extra,extra,extra+2,len(complete)+extra-2])
            self.assertEqual(hits[0]['state'],'exact-lf-prefix' if extra else 'identical-bytes')
            self.assertEqual(hits[2]['suffixLF'],1)
        first=make('lf-no-active-match',1,b'unrelated',[(name+'.1',b'a'),(name+'.prev',b'b\n')])
        last=make('lf-partial-match',2,b'a\nmore\n',[(name+'.previous',b'a')])
        files=intake_receipt(last,previous=first)['evidenceFilesV1']['physicalByMemberV1']
        self.assertNotIn('previousFamilyMatchesV1',files[name])
        self.assertEqual(files[name+'.previous']['previousFamilyMatchesV1'],
                         [dict(member=name+'.1',state='identical-bytes')])
        from route_log_field_returns import broadcast_summary
        large=b'a'*(8*1024**2-1)+b'\n'
        first=make('lf-large-old',1,b'a\n',[(name+'.1',large)])
        for i,tail in enumerate((b'',b'next\n')):
            last=make('lf-large-new'+str(i),2,large+tail)
            msg=broadcast_summary(intake_receipt(last,previous=first))['message']
            self.assertIn(name+'.1',msg)
            self.assertIn('\u76f8\u540c' if not tail else '\u4f59 1 \u4e2a LF',msg)
        base=make('lf-truncated',1,b'a')
        for tag,data,state in [('same',b'a','identical-bytes'),('tail',b'a\n','previous-tail-unterminated')]:
            v=intake_receipt(make('lf-'+tag,2,data),previous=base)
            self.assertEqual(v['evidenceFilesV1']['physicalByMemberV1'][name]['previousActiveV1']['state'],state)
        alias=make('lf-alias',2,b'a',[(name.upper(),b'a')])
        self.assertNotIn(name,intake_receipt(alias)['evidenceFilesV1']['physicalByMemberV1'])
        broken=make('lf-bad',1,b'bad-crc')
        broken.write_bytes(broken.read_bytes().replace(b'bad-crc',b'bad-BAD'))
        self.assertNotIn('evidenceFilesV1',intake_receipt(broken))
        self.assertNotIn('previousZipSha256',intake_receipt(last,previous=broken)['evidenceFilesV1'])

    def test_router_gate_request_deltas_require_ordered_matching_process(self):
        from route_log_field_returns import intake_receipt
        def make(tag,ordinal,tick,enable,disable,*,birth='92'):
            manifest=self.manifest(str(ordinal),tick=str(tick),birth=birth)
            op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
            doc=dict(schemaVersion=1,exportOperation=op,files=[],
                     evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            if enable is not None:
                doc['domainGateSaveV1']=dict(scope='process-domain-set-settings-call-nonatomic-not-restart-proof',
                    enable=dict(returnedTrue=1,returnedFalse=enable,threw=0),
                    disable=dict(returnedTrue=2,returnedFalse=0,threw=disable))
                doc['domainGateRequestsV1']=dict(scope='process-domain-set-requests-nonatomic-not-clicks-or-persistence',
                    enable=dict(missingProof=0,admissionRejected=enable,exiting=0,retired=1,applied=ordinal),
                    disable=dict(missingProof=0,admissionRejected=0,exiting=0,retired=disable,applied=2))
            return self.make_zip('gate-delta-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(doc))])
        before=make('before',1,100,2,1)
        after=make('after',2,200,4,1)
        key='domainGateRequestDeltaV1'
        from route_log_field_returns import broadcast_summary
        receipt=intake_receipt(after,previous=before)
        notice=broadcast_summary(receipt)['message']
        self.assertIn('Native 两快照增量，非点击数）：许可校验拒绝 2',notice)
        self.assertNotIn('Native 进程累计',notice)
        self.assertNotIn('写入前许可失效',notice)
        self.assertIn('配置写入两快照增量，非点击数）：返回失败 2',notice)
        self.assertNotIn('发生异常',notice)
        self.assertEqual(receipt['domainGateSaveDeltaV1']['enable'],dict(returnedTrue=0,returnedFalse=2,threw=0))
        view=receipt[key]
        self.assertEqual(view['state'],'reported')
        self.assertEqual(view['previousZipSha256'],intake_receipt(before)['zipSha256'])
        self.assertEqual(view['enable'],dict(missingProof=0,admissionRejected=2,exiting=0,retired=0,applied=1))
        self.assertTrue(all(n==0 for n in view['disable'].values()))
        for tag,prior,state in [('regression',make('regressed',1,100,2,3),'counter-regression'),
                                ('bad',make('bad',1,100,True,1),'invalid'),
                                ('legacy',make('legacy',1,100,None,1),'not-reported')]:
            check=intake_receipt(after,previous=prior)
            self.assertEqual(check['domainGateSaveDeltaV1']['state'],state)
            result=check[key]
            self.assertEqual(result['state'],state,tag)
            self.assertNotIn('enable',result)
        for other in [after,make('foreign',1,100,2,1,birth='93'),make('later',1,300,2,1),
                      make('ordinal',2,100,2,1)]:
            self.assertNotIn(key,intake_receipt(after,previous=other))
        self.assertNotIn(key,intake_receipt(after))

    def test_router_single_intake_previous_health_requires_two_bound_archives(self):
        from route_log_field_returns import intake_receipt
        name='virtual-gamepad.log'
        def make(tag,ordinal,tick,*,birth='92',count=1,pending=0,stage='rotation-size-still-at-limit'):
            manifest=self.manifest(str(ordinal),tick=str(tick),birth=birth)
            op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
            witness=dict(stage=stage,tickKnown=True,tick=100,bufferedRowsAtObservation=0,
                         errorCodeObserved=False,errorCode=None) if count else None
            slot=dict(file=name,failureObservations=count,counterSaturated=False,pendingRows=pending,
                      streamOpen=True,streamGood=True,first=witness,last=witness,
                      appendActivityV1=dict(calls=10,streamAcceptedLines=10,
                        scope='writer-instance-cumulative;before-flush;not-durability-or-retained-rows'))
            wrapper=dict(schemaVersion=1,writerPid=37,counterLimit=2**53-1,domainSnapshotTickMs=str(tick+1),
                         evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
                         snapshotAtomicAcrossSinks=False,fileWriteProof=False,sinks=[slot])
            doc=dict(schemaVersion=1,exportOperation=op,files=[],bufferedNativeLogEvidence=wrapper,
                     evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            return self.make_zip('prev-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(doc)),(name,b'private-data')])
        prior=make('prior',1,200)
        now=make('current',2,400,pending=2)
        def compare(before,after=now):
            report=intake_receipt(after,previous=before)
            self.assertEqual(report['state'],'operation-matched')
            self.assertNotIn('private',json.dumps(report))
            return report['writerHealthComparisonV1']
        self.assertNotIn('writerHealthComparisonV1',intake_receipt(now))
        from route_log_field_returns import broadcast_summary
        summary=broadcast_summary(intake_receipt(now,previous=prior))
        self.assertIn('历史失败未增加',summary['message'])
        self.assertNotIn('新增失败观察',summary['message'])
        self.assertNotIn('private',summary['message'])
        self.assertIn('新增失败观察 1',broadcast_summary(intake_receipt(now,
                      previous=make('empty-health',1,200,count=0)))['message'])
        self.assertEqual(broadcast_summary(intake_receipt(now,previous=now))['state'],'withheld-duplicate')
        command=[sys.executable,'-B',str(Path(__file__).with_name('route_log_field_returns.py')),
                 '--intake',str(now),'--previous-intake',str(prior),'--broadcast-summary']
        child=subprocess.run(command,capture_output=True)
        self.assertEqual(child.returncode,0,child.stderr)
        self.assertEqual(json.loads(child.stdout),summary)
        folder=self.directory/'broadcast-history'
        folder.mkdir()
        intake=folder/'intake.json'
        broadcast=folder/'broadcast.json'
        current=intake_receipt(now)
        intake.write_text(json.dumps(current),encoding='utf-8')
        recipient=dict(threadId='12345678-1234-5678-9123-abcdef012345',accepted=True,title='private-title')
        def check_history(rows,expected='withheld-review',prompt=summary['message']):
            broadcast.write_text(json.dumps(dict(prompt=prompt,result=rows)),encoding='utf-8')
            response=broadcast_summary(current,records=[folder])
            self.assertEqual(response['state'],expected)
            self.assertNotIn('message',response)
            self.assertNotIn('private',json.dumps(response))
            self.assertNotIn(recipient['threadId'],json.dumps(response))
            return response
        verified=check_history([recipient],'withheld-duplicate')
        result=subprocess.run(command+['--broadcast-record',str(folder)],capture_output=True)
        self.assertEqual(result.returncode,1,result.stderr)
        self.assertEqual(json.loads(result.stdout),verified)
        for rows in ([],[recipient,recipient],[dict(recipient,accepted=1)],[dict(recipient,ok=True)],
                     [dict(title='private',accepted=True)],[recipient,dict(recipient,accepted=False)]):
            check_history(rows)
        check_history([recipient],prompt='private')
        check_history([recipient],prompt=summary['zipSha256']+'f')
        legacy=dict(sha256=summary['zipSha256'],crcChecked=current['crc']['members'],path=str(now),
                    op=dict(id=current['exportOperationId'],writerProcessCreation100ns=current['writerProcessCreation100ns']))
        intake.write_text(json.dumps(legacy),encoding='utf-8')
        check_history([recipient],'withheld-duplicate',prompt=now.as_posix())
        check_history([recipient],prompt=now.as_posix()+'.bak')
        intake.write_text(json.dumps(intake_receipt(prior)),encoding='utf-8')
        self.assertEqual(broadcast_summary(current,records=[folder])['state'],'draft')
        other=intake_receipt(prior)['zipSha256']
        def bulk(doc,expected):
            intake.write_text(json.dumps(doc),encoding='utf-8')
            response=broadcast_summary(current,records=[folder])
            self.assertEqual(response['state'],expected)
            self.assertNotIn('private',json.dumps(response))
            self.assertNotIn(other,json.dumps(response))
            self.assertNotIn('acceptedThreads',json.dumps(response))
            if expected!='draft':
                self.assertNotIn('message',response)
            return response['recordChecksV1'][0]
        row=dict(path='private.zip',sha256=other,crc=True,operationMatch=True,members=3)
        nested=dict(path='G:/private.zip',bytes=42,sha256=other)
        for meta in (dict(entries=[],source='private',scope='private'),
                     dict(observedAtUtc='private',scope='private',providerCandidateContinuesAt='private',
                          priorPrivateProviderTestsOrImportCompleted=False)):
            self.assertEqual(bulk(dict(meta,archive=nested),'draft')['state'],'different-archive')
            hit=dict(nested,sha256=current['zipSha256'].upper())
            self.assertEqual(bulk(dict(meta,archive=hit),'withheld-review')['binding'],'legacy-nested-digest')
            for bad in (dict(nested,bytes=True),dict(nested,path='private.zip'),dict(nested,sha256=other[:12])):
                bulk(dict(meta,archive=bad),'withheld-review')
            bulk(dict(meta,archive=nested,zipSha256=other),'withheld-review')
        legacy=dict(archive='private.zip',readComplete=True,warnings={},violations={},build={},periodic={},deck=None)
        keyed=dict(sendAccepted=['private'],archives={other:legacy})
        self.assertEqual(bulk(keyed,'draft')['state'],'different-archive')
        self.assertEqual(bulk(dict(keyed,archives={current['zipSha256'].upper():legacy}),
                              'withheld-review')['binding'],'legacy-keyed-inventory')
        second=dict(legacy,archive='other.zip')
        both=dict(keyed,archives={other:legacy,'f'*64:second})
        sleep={k:v for k,v in legacy.items() if k!='deck'}
        self.assertEqual(bulk(dict(keyed,archives={other:dict(sleep,sleep={},duplicate='copy.zip')}),
                              'draft')['archives'],1)
        overview=dict(schemaVersion=1,uniqueArchives=2,duplicateArchiveInputs=0,archivesWithIncompleteMemberReads=0)
        self.assertEqual(bulk(dict(both,overlap=overview),'draft')['archives'],2)
        pair=dict(earlier='private.zip',later='other.zip',overlap=[])
        self.assertEqual(bulk(dict(both,pairs=[pair]),'draft')['archives'],2)
        for bad in (dict(keyed,archives={}),dict(keyed,archives={other[:12]:legacy}),
                    dict(keyed,archives={other:legacy,other.upper():second}),
                    dict(keyed,archives={other:dict(legacy,readComplete=1)}),
                    dict(keyed,archives={other:dict(legacy,deck=True)}),
                    dict(both,overlap=dict(overview,archivesWithIncompleteMemberReads=False)),
                    dict(keyed,archives={other:dict(legacy,sha256=other)}),
                    dict(keyed,archives={other:dict(legacy,archive='../private.zip')}),
                    dict(keyed,archives={other:legacy,'f'*64:legacy}),
                    dict(keyed,sendAccepted=[]),dict(keyed,pairs=[pair]),
                    dict(both,overlap=dict(schemaVersion=1,uniqueArchives=1)),
                    dict(keyed,accepted=[])):
            bulk(bad,'withheld-review')
        for entry in (row,dict(name='private.zip',sha256=other,crcPassed=True),
                      dict(archive='private.zip',zipSha256=other,crcPassed=True,members=3)):
            def wrap(rows):
                return rows if 'path' in entry else dict(archives=rows,accepted=['private'])
            key='zipSha256' if 'zipSha256' in entry else 'sha256'
            matched=dict(entry,**{key:current['zipSha256'].upper()})
            self.assertEqual(bulk(wrap([entry]),'draft')['state'],'different-archive')
            self.assertEqual(bulk(wrap([entry,matched]),'withheld-review')['binding'],'legacy-batch-digest')
            for bad in ([],[entry]*129,[entry,entry],[dict(entry,**{key:other[:12]})],
                        [dict(entry,sha256=other,zipSha256=other)],[entry,None]):
                bulk(wrap(bad),'withheld-review')
        for bad in ([dict(row,crc=1)],[dict(row,operationMatch=False)],[dict(row,members=True)],
                    dict(archives=[row],accepted=[],sha256=other),[dict(row,otherArchive='private')]):
            bulk(bad,'withheld-review')
        intake.write_text('{"sha256":"a","sha256":"b"}',encoding='utf-8')
        check_history([recipient])
        intake.write_bytes(b'x'*(256*1024+1))
        check_history([recipient])
        child=subprocess.run(command+['--announced-sha256',summary['zipSha256'].upper()],capture_output=True)
        self.assertEqual(child.returncode,1,child.stderr)
        blocked=json.loads(child.stdout)
        self.assertEqual(blocked['state'],'withheld-duplicate')
        self.assertNotIn('message',blocked)
        same=compare(prior)
        self.assertEqual(same['previousZipSha256'],hashlib.sha256(prior.read_bytes()).hexdigest())
        self.assertEqual(same['byMember'][name],dict(state='reported',additionalFailureObservations=0,
                         pendingBefore=0,pendingAfter=2,unchangedFailureHistory=True))
        fresh=compare(make('clean',1,200,count=0))['byMember'][name]
        self.assertEqual(fresh['lastNewFailureStage'],'rotation-size-still-at-limit')
        self.assertEqual(compare(now)['state'],'duplicate-archive')
        self.assertEqual(compare(now,prior)['state'],'operation-order-unqualified')
        self.assertEqual(compare(make('restart',1,200,birth='99'))['state'],'different-writers')
        self.assertEqual(compare(make('variant',2,400))['state'],'same-ordinal-distinct-archives')
        self.assertEqual(compare(make('bad',1,200,stage='private'))['state'],'no-comparable-windows')
        damaged=make('crc',1,200)
        damaged.write_bytes(damaged.read_bytes().replace(b'private-data',b'changed-data'))
        self.assertEqual(compare(damaged)['state'],'previous-unverified')
        for before,code in ((prior,0),(damaged,1)):
            result=subprocess.run([sys.executable,'-B',str(Path(__file__).with_name('route_log_field_returns.py')),
                '--intake',str(now),'--previous-intake',str(before)],capture_output=True)
            self.assertEqual(result.returncode,code,result.stderr)
            self.assertEqual(json.loads(result.stdout),intake_receipt(now,previous=before))

    def test_router_single_intake_exposes_only_relative_bound_clocks(self):
        from route_log_field_returns import intake_receipt
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        detail,virtual,resident='native-detail.log','virtual-gamepad.log','native-lifecycle.log'
        def read(tag, *, tick='300', wall='134401550065418552', bad=None, other=False, alias=False,
                 extra=(), historical=False, short=False, flush=False, indices=None, counter=None):
            rows=[]
            for name,field,ms,utc in [(detail,'nativeDetailWriterBoundary','270','134401550065218552'),
                                      (virtual,'virtualGamepadWriterBoundary',tick,wall),
                                      (resident,'nativeLifecycleWriterBoundary','260','134401550065118552')]:
                copy=dict(schema=1,scope='original-shared-copy-calls-only',stage='copied',
                          sourceSizeKnown=True,sourceBytesAtOpen=7,successfulReadBytes=7,successfulWriteBytes=7,
                          readCalls=1,writeCalls=1,destinationCreated=True,copyComplete=True,sourceStabilityProven=False,
                          durableWriteProven=False,resourceReturnProven=False)
                copy[field]='flush-failed' if flush and name==virtual else 'captured-under-writer-lock'
                if not historical:
                    copy['writerSizeClockV1']=dict(tickMs=ms,utc100ns=utc)
                rows.append(dict(entry=name,bytes=7,copyObservation=copy))
                if indices is not None:
                    rows[-1]['listIndex']=indices[len(rows)-1]
            if alias:
                rows.append(dict(rows[1],entry=virtual.upper()))
            doc=dict(schemaVersion=1,evidenceScope='actual-staged-files',files=[dict(entry='private')]*100+rows,
                     archiveAttemptContext=dict(schema=1,attempt=2,maxAttempts=2,
                        scope='ordinary-export-staging-attempt;diagnostic-only',
                        exportOperation=dict(op,writerProcessCreation100ns='91') if other else op))
            if counter is not None:
                doc['virtualEventOpenV1']=dict(schema=1,listIndex=indices[1],tickMs=counter,flushReturned=True,
                    scope='virtual-gamepad.log;writer-cumulative-after-source-open;not-durability')
            p=self.make_zip('cut-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(dict(exportOperation=op))),
                ('log-export-snapshot.json',bad if bad is not None else json.dumps(doc)),
                (detail,b'private'),(virtual,b'short' if short else b'private'),(resident,b'private'),*extra])
            result=intake_receipt(p)
            self.assertEqual(result['state'],'operation-matched')
            v=result['sourceCutsV1']
            self.assertNotIn('private',json.dumps(v))
            self.assertNotIn('134401550065',json.dumps(v))
            self.assertNotIn('utc100ns',json.dumps(v))
            return v
        v=read('good')
        from route_log_field_returns import _log_evidence_coverage
        package=dict.fromkeys(('missingSelectionV1','deckTextV1','rendererGatePowerV1','deckZeroAxesV1','rendererGateRecoveryV1','neptuneNoSampleReadV1','rendererFanGateV1','domainGateSaveV1','neptuneReadOmissionV1','rendererGateStagesV1','domainGateRequestsV1','virtualGateTicksV1','logMaintenanceV1','writerSizeClockV1',
                               'virtualEventOpenV1','gyroStatusAdmissionV1','rotationAtOpenV1','rotationCallsAtOpenV1','modeTransportWindowV1','hintCountsV1',
                                  'loaderExitKnownV1','loaderStopExitQueryErrorV1','loaderStopHadJobV1','loaderStopJobObservationV1','loaderRetentionV1','manualOpen','readReusedHealthy','motionAdmissionRouteV1','selectorObservationV1','motionRuntimeEnabledV1','controllerEdgeV1','physicalMaskV1','neptuneSelectionV1','neptunePairGateV1','neptuneSourceReadV1','neptuneProcessorPathV1','gyroHostBindingV1','motionTriggerGateV1','outputNeutralPlanV1','busTicksV1','notReadyAxesV1','readAttemptSequenceV1','controllerReadAttemptV1','oemCancelGateV1','windowsAgeGateV1','winrtProbeV1','queuedHintV1','resumeGateV1','desktopIsolationSequenceV1'),True)
        motion=dict(sourceCutsV1=v,queueSnapshotV1=dict(gyroStatusDueV1=12),
                    exportGatesV1=dict(virtualTimeline=dict(observationClockV1=dict(state='reported')),
                                       maintenanceV1=dict(state='ambiguous')),
                    virtualEventWriterV1=dict(sourceOpenV1=dict(state='size-clock-conflict')))
        fields=_log_evidence_coverage(motion,package)['fields']
        self.assertEqual({k:f['archiveState'] for k,f in fields.items()},dict(
            missingSelectionV1='row-not-inspected',deckTextV1='row-not-inspected',rendererGatePowerV1='unverified',deckZeroAxesV1='row-not-inspected',rendererGateRecoveryV1='unverified',neptuneNoSampleReadV1='row-not-inspected',rendererFanGateV1='unverified',domainGateSaveV1='unverified',neptuneReadOmissionV1='row-not-inspected',rendererGateStagesV1='unverified',domainGateRequestsV1='unverified',virtualGateTicksV1='reported',logMaintenanceV1='ambiguous',writerSizeClockV1='reported',
            virtualEventOpenV1='size-clock-conflict',gyroStatusAdmissionV1='row-not-inspected',
            rotationAtOpenV1='unverified',rotationCallsAtOpenV1='unverified',modeTransportWindowV1='row-not-inspected',
            hintCountsV1='row-not-inspected',loaderExitKnownV1='row-not-inspected',
            loaderStopExitQueryErrorV1='row-not-inspected',loaderStopHadJobV1='row-not-inspected',
            loaderStopJobObservationV1='row-not-inspected',loaderRetentionV1='row-not-inspected',
            manualOpen='row-not-inspected',readReusedHealthy='row-not-inspected',motionAdmissionRouteV1='row-not-inspected',selectorObservationV1='row-not-inspected',motionRuntimeEnabledV1='row-not-inspected',controllerEdgeV1='row-not-inspected',physicalMaskV1='row-not-inspected',neptuneSelectionV1='row-not-inspected',neptunePairGateV1='row-not-inspected',neptuneSourceReadV1='row-not-inspected',neptuneProcessorPathV1='row-not-inspected',gyroHostBindingV1='row-not-inspected',motionTriggerGateV1='row-not-inspected',outputNeutralPlanV1='row-not-inspected',busTicksV1='row-not-inspected',notReadyAxesV1='row-not-inspected',readAttemptSequenceV1='row-not-inspected',controllerReadAttemptV1='row-not-inspected',oemCancelGateV1='row-not-inspected',windowsAgeGateV1='row-not-inspected',winrtProbeV1='row-not-inspected',queuedHintV1='row-not-inspected',resumeGateV1='row-not-inspected',desktopIsolationSequenceV1='row-not-inspected'))
        gyro='gyro-motion-samples.log'
        motion['sampleWritersV1']={gyro:dict(sourceOpenV1=dict(state='reported'))}
        self.assertEqual(_log_evidence_coverage(motion,package)['fields']['rotationAtOpenV1']['archiveState'],
                         'not-reported')
        frame=dict(sourceOpenV1=dict(state='reported',rotationIntervalV1=dict(state='reported',
                        attemptsAtAvailability=0,additionalAttempts=0)))
        mixed=_log_evidence_coverage(motion,package,frame=frame)
        self.assertEqual(mixed['rotationIntervalsByMemberV1'],{gyro:'not-reported','virtual-gamepad-frames.log':'reported'})
        self.assertEqual(mixed['fields']['rotationAtOpenV1']['archiveState'],'mixed')
        self.assertEqual(mixed['fields']['rotationCallsAtOpenV1']['archiveState'],'no-attempts')
        frame['sourceOpenV1']['rotationIntervalV1']['additionalAttempts']=1
        self.assertEqual(_log_evidence_coverage(motion,package,frame=frame)['fields']['rotationCallsAtOpenV1']
                         ['archiveState'],'not-reported')
        frame['sourceOpenV1']['rotationIntervalV1']['callbackDeltaV1']=dict(state='reported')
        self.assertEqual(_log_evidence_coverage(motion,package,frame=frame)['fields']['rotationCallsAtOpenV1']
                         ['archiveState'],'reported')
        motion['sampleWritersV1'][gyro]['sourceOpenV1']['rotationIntervalV1']=dict(state='unreported')
        self.assertEqual(_log_evidence_coverage(motion,package)['rotationIntervalsByMemberV1'][gyro],
                         'baseline-unreported')
        self.assertEqual(v['attempt'],2)
        self.assertEqual(v['virtualMinusDetail'],dict(tickMs=30,order='virtual-later'))
        self.assertEqual(read('negative',tick='251',wall='134401550065118552')['virtualMinusDetail'],
                         dict(tickMs=-19,order='native-detail-later'))
        self.assertEqual(read('mixed',tick='251')['virtualMinusDetail']['order'],'clock-order-conflict')
        self.assertEqual(read('same',tick='270')['virtualMinusDetail']['order'],'equal-tick')
        for label,kwargs in [('same-order',dict(tick='270',counter='270')),('legacy-order',dict(historical=True))]:
            arm=read(label,indices=[1,2,0],**kwargs)
            self.assertEqual(arm['copySequenceV1'],dict(state='reported',order=[resident,detail,virtual]))
        for label,indices,kwargs,expected in [
                ('duplicate-index',[1,1,0],{},'invalid-list-index'),
                ('bool-index',[True,2,0],{},'invalid-list-index'),
                ('order',[2,1,0],{},'tick-order-conflict'),
                ('wall-order',[1,2,0],dict(wall='134401550065118551'),'wall-order-conflict'),
                ('inverted-counter',[1,2,0],dict(counter='299'),'event-counter-clock-conflict'),
                ('bad-counter',[1,2,0],dict(counter=False),'event-counter-unqualified')]:
            arm=read(label,indices=indices,**kwargs)
            self.assertEqual(arm['copySequenceV1']['state'],expected)
            self.assertNotIn('virtualMinusDetail',arm)
        for tag,kwargs,state in [('short',dict(short=True),'copy-unqualified'),('bad',dict(tick=True),'invalid-clock'),
                ('early',dict(tick='239'),'before-export'),('flush',dict(flush=True),'copy-unqualified'),
                ('alias',dict(alias=True),'missing-or-ambiguous'),('old',dict(historical=True),'not-reported'),
                ('case',dict(extra=[(virtual.upper(),b'private')]),'missing-or-ambiguous')]:
            v=read(tag,**kwargs)
            self.assertEqual(v['byMember'][virtual],state)
            self.assertNotIn('virtualMinusDetail',v)
        self.assertEqual(read('foreign',other=True),dict(state='operation-unqualified'))
        self.assertEqual(read('json',bad=b'{'),dict(state='unreadable'))
        self.assertEqual(read('duplicate',extra=[('LOG-EXPORT-SNAPSHOT.JSON',b'{}')]),dict(state='member-ambiguous'))

    def test_router_single_intake_preserves_gate_edges_without_inferring_sensor(self):
        from route_log_field_returns import intake_receipt
        def scan(tag,history,foreign=False,requests=None,renderer=None,fan=None):
            manifest=self.manifest(detail=OFF_FIELDS+b'domainLogsGyro=1\n'+history)
            op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
            if foreign:
                op=dict(op,writerProcessCreation100ns='123')
            doc=dict(exportOperation=op,schemaVersion=1,files=[],detailEnabled=False,gyroDetailEnabled=True,
                     evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            if requests is not None: doc['domainGateRequestsV1']=requests
            if renderer is not None: doc['rendererGateStagesV1']=renderer
            if fan is not None: doc.update(fan)
            path=self.make_zip('intake-gate-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(doc)),('virtual-gamepad-samples.log',b'old')])
            return intake_receipt(path)
        first='2026-12-24T12:00:05.000 on private-source pid=37'
        last='2026-12-24T12:00:04.000 off private-source pid=37'
        gates=scan('switched',timeline(first,last))['detailGatesV1']
        self.assertNotIn('private-source',json.dumps(gates))
        self.assertEqual(gates['virtualTimeline']['retainedPattern'],'both-states')
        self.assertEqual(gates['virtualTimeline']['last']['value'],'off')
        self.assertEqual(gates['virtual']['manifest'],'off')
        self.assertEqual(gates['gyro']['availability'],'on')
        self.assertEqual(gates['sensorAtQueueSnapshot'],'unverified')
        self.assertEqual(scan('off',timeline(last))['detailGatesV1']['virtualTimeline']['retainedPattern'],'off-only')
        self.assertNotIn('retainedPattern',scan('bad',timeline(first,first))['detailGatesV1']['virtualTimeline'])
        self.assertNotIn('detailGatesV1',scan('foreign',timeline(first,last),True))
        self.assertEqual(gates['virtualTimeline']['observationClockV1']['state'],'not-reported')
        self.assertEqual(gates['maintenanceV1']['state'],'not-reported')
        self.assertEqual(gates['fanGateV1']['renderer'],dict(state='not-reported'))
        def fan_snapshot(tag,gate,native=True,flag=b'enabled-token'):
            meta=b'fanDiagnosticEnabled=1\nfanHostLoggingFlagV1='+flag+b'\n'
            result=scan('fan-'+tag,meta,fan=dict(rendererFanGateV1=gate,fanDiagnosticEnabled=native))
            return result['detailGatesV1']['fanGateV1']
        confirmed=dict(state='reported',enabled=True,observed=True)
        synced=fan_snapshot('confirmed',confirmed)
        self.assertEqual(synced['rendererVsAvailability'],'agrees')
        self.assertEqual(synced['native']['virtualManifestComparison'],'disagrees')
        self.assertEqual(synced['hostFlag']['nativeExportComparison'],'agrees')
        split=fan_snapshot('split',confirmed,False,b'missing')
        self.assertEqual(split['rendererVsAvailability'],'disagrees')
        self.assertEqual(split['native']['comparison'],'disagrees')
        self.assertEqual(split['hostFlag']['nativeExportComparison'],'disagrees')
        self.assertEqual(fan_snapshot('initial',dict(confirmed,observed=False,enabled=False))['rendererVsAvailability'],'unverified')
        self.assertEqual(fan_snapshot('bad-native',confirmed,1)['rendererVsAvailability'],'unverified')
        for j,bad in enumerate([dict(confirmed,observed=1),dict(confirmed,enabled=0),None,dict(confirmed,text='private')]):
            item=fan_snapshot(str(j),bad,flag=b'private')
            self.assertEqual(item['renderer'],dict(state='invalid'))
            self.assertNotIn('private',json.dumps(item))
        self.assertEqual(gates['rendererGateStagesV1'],dict(state='not-reported'))
        stages=dict(noPermit=1,invoked=2,retried=1,powerRejected=1,otherRejected=0,
                    opposite=0,replyUnknown=0,confirmed=1)
        renderer=dict(state='reported',scope='renderer-module-only-not-native-write-proof',
                      enable=stages,disable=dict(stages,confirmed=0))
        def observed(tag,data):
            return scan('renderer-'+tag,timeline(last),renderer=data)['detailGatesV1']['rendererGateStagesV1']
        self.assertEqual(observed('ok',renderer),renderer)
        self.assertEqual(gates['rendererGateRecoveryV1'],dict(state='not-reported'))
        self.assertEqual(gates['rendererGatePowerV1'],dict(state='not-reported'))
        def power(tag,entry,counts=renderer):
            r=scan('power-'+tag,timeline(last),renderer=counts,fan=dict(rendererGatePowerV1=entry))
            return r['detailGatesV1']['rendererGatePowerV1']
        denial=dict(state='reported',direction='enable',invocation=1,decision='retried')
        for mode in ['retried','unconfirmed','inactive','pending','scope-changed','scope-unavailable','revision-not-newer','revoked']:
            self.assertEqual(power(mode,dict(denial,decision=mode))['decision'],mode)
        for i,patch in enumerate([dict(decision='private'),dict(invocation=True),dict(direction=[]),dict(private=False)]):
            self.assertEqual(power('bad'+str(i),dict(denial,**patch)),dict(state='invalid'))
        again=dict(denial,decision='rejected-again')
        self.assertEqual(power('again',again),dict(state='inconsistent'))
        self.assertEqual(power('later',dict(denial,invocation=2)),dict(state='inconsistent'))
        self.assertEqual(power('missing',denial,None),dict(state='unverified'))
        self.assertEqual(power('again-ok',again,dict(renderer,enable=dict(stages,powerRejected=2,confirmed=0)))['state'],'reported')
        lost=dict(renderer,enable=dict(stages,confirmed=0,replyUnknown=1))
        record=dict(state='reported',direction='enable',invocation=2,cause='timeout',readback='off')
        def recovery(tag,entry,counts=lost):
            r=scan('recovery-'+tag,timeline(last),renderer=counts,fan=dict(rendererGateRecoveryV1=entry))
            return r['detailGatesV1']['rendererGateRecoveryV1']
        for i,mode in enumerate(['on','off','skipped','unconfirmed','pending','timeout']):
            result=recovery(str(i),dict(record,readback=mode))
            self.assertEqual((result['state'],result['readback']),('reported',mode))
        for i,patch in enumerate([dict(cause='private'),dict(invocation=True),dict(direction=[]),
                                  dict(readback='private'),dict(extra='private')]):
            self.assertEqual(recovery('bad'+str(i),dict(record,**patch)),dict(state='invalid'))
        self.assertEqual(recovery('legacy',record,None),dict(state='unverified'))
        self.assertEqual(recovery('future',dict(record,invocation=3)),dict(state='inconsistent'))
        self.assertEqual(recovery('zero',record,renderer),dict(state='inconsistent'))
        for tag,value in [('invalid',dict(stages,noPermit=True)),('large',dict(stages,invoked=2**53)),
                          ('extra',dict(stages,text='private'))]:
            self.assertEqual(observed(tag,dict(renderer,enable=value)),dict(state='invalid'))
        for tag,value in [('replies',dict(stages,confirmed=2)),('retry',dict(stages,powerRejected=0)),
                          ('attempts',dict(stages,invoked=1,confirmed=0))]:
            self.assertEqual(observed(tag,dict(renderer,disable=value)),dict(state='inconsistent'))
        self.assertEqual(gates['domainGateRequestsV1'],dict(state='not-reported'))
        cell=dict(missingProof=0,admissionRejected=2,exiting=0,retired=1,applied=4)
        good=dict(scope='process-domain-set-requests-nonatomic-not-clicks-or-persistence',
                  enable=cell,disable=dict(cell,applied=0))
        def counts(tag,requests):
            return scan('request-'+tag,timeline(last),requests=requests)['detailGatesV1']['domainGateRequestsV1']
        self.assertEqual(counts('ok',good),dict(good,state='reported'))
        from route_log_field_returns import broadcast_summary
        receipt=scan('gate-notices',timeline(last),requests=good,renderer=renderer)
        detailed=broadcast_summary(receipt)['message']
        self.assertIn('高频开启（前端模块累计，非点击数）：无许可未发 1',detailed)
        self.assertIn('高频关闭（Native 进程累计，非点击数）：许可校验拒绝 2',detailed)
        self.assertNotIn('private-source',detailed)
        self.assertNotIn('无许可未发',broadcast_summary(receipt,brief=True)['message'])
        self.assertNotIn('许可校验拒绝',broadcast_summary(receipt,brief=True)['message'])
        self.assertEqual(broadcast_summary(receipt,announced=receipt['zipSha256'])['state'],'withheld-duplicate')
        self.assertNotIn('detailGatesV1',scan('request-foreign',timeline(last),True,good))
        for i,bad in enumerate([False,-1,1<<64,1.0,'private']):
            self.assertEqual(counts(str(i),dict(good,disable=dict(cell,retired=bad))),dict(state='invalid'))
        for i,bad in enumerate([{},dict(good,scope='private'),dict(good,enable={}),
                                dict(good,enable=dict(cell,private='text'))]):
            self.assertEqual(counts('schema'+str(i),bad),dict(state='invalid'))
        def maintenance(tag,data):
            history=timeline(first,last)+b'virtualGateTicksV1=0,250,239,241\nlogMaintenanceV1='+data+b'\n'
            detail=scan('maintenance-'+tag,history)['detailGatesV1']
            self.assertEqual(detail['virtualTimeline']['observationClockV1']['afterStart'],1)
            return detail['maintenanceV1']
        paused=maintenance('mixed',b'2,1,0,1,1,1,1,1')
        self.assertEqual((paused['gyroPaused'],paused['virtualPaused'],paused['deleteAttemptErrors'],
                          paused['restoreFailures'],paused['inProgress']),(1,0,1,1,True))
        for tag,data,state in [('both',b'1,1,1,0,1,0,0,0','reported'),
                ('short',b'1,0','invalid'),('bad',b'1,0,0,0,1,0,0,private','invalid'),
                ('repeat',b'0,0,0,0,0,0,0,0\nlogMaintenanceV1=0,0,0,0,0,0,0,0','ambiguous'),
                ('ack',b'1,0,1,1,0,0,0,0','inconsistent'),('attempt',b'1,0,0,0,0,1,0,0','inconsistent'),
                ('active',b'0,0,0,0,0,0,0,2','inconsistent'),('restore',b'1,1,1,0,1,0,2,0','inconsistent')]:
            self.assertEqual(maintenance(tag,data)['state'],state,tag)
        def clock(tag,data,rows=(first,last)):
            history=timeline(*rows)+b'virtualGateTicksV1='+data+b'\n'
            return scan('ticks-'+tag,history)['detailGatesV1']['virtualTimeline']['observationClockV1']
        self.assertEqual(clock('split',b'0,250,239,241')['lastStrictlyBefore'],'on')
        tied=clock('tie',b'0,241,240,241')
        self.assertEqual((tied['beforeStart'],tied['sameTickAsStart'],tied['afterStart']),(0,1,1))
        self.assertEqual(clock('full',b'3,250'+b',240'*64,(first,last)*32)['trimmedObservations'],3)
        for tag,data,state in [('short',b'0,250,239','invalid'),('back',b'0,250,241,239','inconsistent'),
                ('late',b'0,250,239,251','inconsistent'),('early',b'0,239,230,231','inconsistent'),
                ('trim',b'1,250,239,241','inconsistent'),('range',b'0,18446744073709551616,239,241','inconsistent'),
                ('duplicate',b'0,250,239,241\nvirtualGateTicksV1=0,250,239,241','unbound')]:
            self.assertEqual(clock(tag,data)['state'],state,tag)

    def test_router_single_intake_routes_sd_fan_and_text_without_guessing_rates(self):
        from route_log_field_returns import _intake_roles,_variant_directory,_variant_lane_delta
        from zipfile import ZipInfo
        def info(name,size=1):
            entry=ZipInfo(name)
            entry.file_size=size
            entry.CRC=0
            return entry
        fan='yeman-fan-host-runtime.'
        items=[info('fan-host-fault.log',24865064),info('fan-lifecycle.log'),
               info('frontend-trace-detail.log.1',12),info('hardware-coordinator.log'),
               info('model-adaptation-signals-session.jsonl'),info('decky-sidebar.log'),
               info('steam-launch.log'),info('steam-launch.log.1'),info('steam/steam-launch.log'),
               info('steam-launch.log.1.1'),info('private.log'),info('battery-charge-host.log',0),
               info('virtual-adaptation.log',40000000),info('VIRTUAL-ADAPTATION.LOG',40000000),
               info(fan+'01.log'),info(fan+'12345678901.log')]
        volumes=[info(fan+str(n)+'.log',n) for n in (6,504,505,506)]
        roles=_intake_roles(items+volumes)
        groups=roles['byRole']
        self.assertEqual(groups['eventsOrLegacyMixed']['rotation'],[v.filename for v in volumes[:0:-1]])
        self.assertEqual(roles['omittedFanRuntimeRotations'],1)
        self.assertEqual(groups['resident']['ambiguous'],['virtual-adaptation.log'])
        self.assertEqual(groups['resident']['empty'],['battery-charge-host.log'])
        self.assertEqual(groups['localText'],dict(active=['steam-launch.log'],rotation=['steam-launch.log.1']))
        self.assertEqual(roles['largestByRoleV1']['resident'],dict(member='fan-host-fault.log',bytes=24865064,rotated=False))
        self.assertEqual(roles['largestByRoleV1']['eventsOrLegacyMixed']['bytes'],506)
        self.assertEqual(groups['snapshot']['active'],['model-adaptation-signals-session.jsonl'])
        self.assertNotIn('private',json.dumps(roles))
        self.assertNotIn('steam/',json.dumps(roles))
        view=_variant_lane_delta([0,1],{0:_variant_directory(items+volumes),1:_variant_directory(volumes[:3])})
        self.assertEqual(view['omittedFanRuntimeRotations'],1)
        self.assertEqual(view['byLane']['eventsOrLegacyMixed'],
                         {'decky-sidebar.log':'presence-differs',fan+'506.log':'presence-differs'})
        self.assertEqual(view['byLane']['detail']['frontend-trace-detail.log.1'],'presence-differs')
        self.assertEqual(view['byLane']['resident']['fan-host-fault.log'],'presence-differs')

    def test_router_distinguishes_identical_bytes_from_same_operation_variants(self):
        inbox=self.directory/'variants'
        inbox.mkdir()
        def add(name,manifest,body):
            with zipfile.ZipFile(inbox/name,'x') as z:
                z.writestr(EXPORT_MANIFEST_NAME,manifest)
                z.writestr('input-capture.jsonl',body)
        add('a.zip',self.manifest(),b'first')
        (inbox/'b.zip').write_bytes((inbox/'a.zip').read_bytes())
        add('c.zip',self.manifest(),b'other')
        with zipfile.ZipFile(inbox/'c.zip','a') as z:
            z.writestr('native-lifecycle.log',b'not parsed')
            z.writestr('gyro-motion-samples.log',b'not parsed')
            z.writestr('GYRO-MOTION-SAMPLES.LOG',b'not parsed')
            z.writestr('private-name',b'not parsed')
        add('d.zip',self.manifest(birth='123'),b'second')
        add('e.zip',self.manifest(tick='241'),b'second')
        add('f.zip',self.manifest(ordinal='2'),b'second')
        add('g.zip',self.manifest(birth=None),b'second')
        self.assertNotIn('manifestOperationCoverageV1',route_field_returns(inbox,[]))
        result=route_field_returns(inbox,[],check_running_marker=True,scan_running_only=True)
        view=result['manifestOperationCoverageV1']
        self.assertEqual(view['variantInputIndices'],[[0,2]])
        delta,=view['variantLanesV1']
        self.assertEqual(delta['inputIndices'],[0,2])
        self.assertEqual(delta['byLane'],dict(detail={'input-capture.jsonl':'size-or-crc-differs'},
            resident={'native-lifecycle.log':'presence-differs'},periodic={'gyro-motion-samples.log':'ambiguous'}))
        self.assertNotIn('private-name',json.dumps(view))
        self.assertEqual((view['distinctClaims'],view['distinctArchivesWithClaim'],view['multiArchiveClaims']),(4,5,1))
        rows=result['archives']
        self.assertEqual(rows[1]['sameBytesAsInputIndexV1'],0)
        self.assertNotIn('operationVariantV1',rows[1])
        self.assertNotIn('manifestOperationKeyV1',rows[6])
        for i in (0,2):
            self.assertEqual(rows[i]['operationVariantV1'],dict(firstInputIndex=0,distinctArchives=2))
        self.assertNotEqual(rows[0]['markerScannedZipSha256'],rows[2]['markerScannedZipSha256'])
        self.assertEqual(rows[0]['manifestOperationKeyV1'],rows[2]['manifestOperationKeyV1'])

    def test_inbox_shape_hints_and_repeated_paths_never_admit_a_wrapper(self):
        inbox = self.directory/'incoming'
        inbox.mkdir()
        name = 'input-host-cost.log.archive.'+'1'*19+'.'+'f'*24+'.zip'
        parts = [('BEGIN.json','{}'),('END.json','{}'),('input-host-cost.log','{}')]
        with zipfile.ZipFile(inbox/name,'x') as z:
            for key,data in parts:
                z.writestr(key,data)
        (inbox/'renamed.zip').write_bytes((inbox/name).read_bytes())
        nested = 'YeManCC-logs-20261219-212559-8724-15286656-1.zip'
        with zipfile.ZipFile(inbox/'wrapper.zip','x') as z:
            z.writestr(nested,self.package.read_bytes())
            z.writestr('image.png',b'not read')
        with zipfile.ZipFile(inbox/'ambiguous.zip','x') as z:
            z.writestr(nested,b'not read')
            z.writestr(nested.upper(),b'not read')
        with zipfile.ZipFile(inbox/'nested.zip','x') as z:
            z.writestr('sub/'+nested,b'not read')
        with zipfile.ZipFile(inbox/name.replace('1','2'),'x') as z:
            for key,data in parts+[('extra','{}')]:
                z.writestr(key,data)
        fast = route_field_returns(inbox,[])
        self.assertNotIn('inboxIdentityCoverageV1',fast)
        verified = route_field_returns(inbox,[],check_running_marker=True,scan_running_only=True)
        self.assertEqual(verified['countsByState'],{'manifest-missing':6})
        self.assertEqual(verified['reviewQueueV1'],[])
        rows = {Path(r['path']).name:r for r in verified['archives']}
        self.assertTrue(all('runningMarkerScanV1' not in r for r in rows.values()))
        self.assertEqual(rows[name]['containerHintV1'],'input-host-cost-volume-name-and-members')
        self.assertEqual(rows['wrapper.zip']['containerHintV1'],'single-root-export-zip-name')
        self.assertEqual(rows['ambiguous.zip']['containerHintV1'],'multiple-root-export-zip-names')
        self.assertNotIn('containerHintV1',rows['nested.zip'])
        self.assertNotIn('containerHintV1',rows['renamed.zip'])
        self.assertNotIn('containerHintV1',rows[name.replace('1','2')])
        coverage = verified['inboxIdentityCoverageV1']
        self.assertEqual((coverage['distinctDigests'],coverage['repeatedPaths'],coverage['unverifiedPaths']),(5,1,0))
        self.assertEqual(rows['renamed.zip']['sameBytesAsInputIndexV1'],1)

    def test_verified_inbox_router_keeps_unreadable_byte_evidence_out_of_review_queues(self):
        delivery, inbox = (self.directory / name for name in ('delivery-bytes', 'inbox-bytes'))
        delivery.mkdir()
        inbox.mkdir()
        (delivery / 'YeManCC.zip').write_bytes(self.package.read_bytes())
        (delivery / 'DELIVERY-VERIFIED.json').write_text(json.dumps(self.receipt), encoding='utf-8')
        payloads = {'empty.zip': b'', 'zero.zip': bytes(389120), 'opaque.zip': b'\x00X'}
        for name, raw in payloads.items():
            (inbox / name).write_bytes(raw)
        targets = [('isolation', delivery)]
        fast = route_field_returns(inbox, targets)
        verified = route_field_returns(inbox, targets, check_running_marker=True, scan_running_only=True)
        self.assertEqual(verified['countsByState'], {'unreadable': 3})
        self.assertEqual(verified['reviewQueueV1'], [dict(delivery='isolation', distinctArchives=[])])
        self.assertTrue(all('archiveByteEvidenceV1' not in row for row in fast['archives']))
        by_name = {Path(row['path']).name: row for row in verified['archives']}
        for name, state in (('empty.zip', 'empty-file'), ('zero.zip', 'nonempty-all-zero-file')):
            raw = payloads[name]
            row = by_name[name]
            self.assertEqual(row['zipSha256'], hashlib.sha256(raw).hexdigest())
            self.assertEqual(row['archiveByteEvidenceV1'], dict(state=state, bytes=len(raw),
                nextCheck='return-readable-original-export', highFrequency='keep-off',
                provesExportFailureCause=False))
            self.assertNotIn('matchingDeliveries', row)
        self.assertNotIn('archiveByteEvidenceV1', by_name['opaque.zip'])

    def test_running_marker_router_requires_disk_writer_and_availability_operation(self):
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_AVAILABILITY, RUNNING_NATIVE_SCOPE
        delivery, inbox = (self.directory / name for name in ('delivery-marker', 'inbox-marker'))
        delivery.mkdir()
        inbox.mkdir()
        build_id = 'a' * 64
        marker = NATIVE_BUILD_MARKER + build_id
        exe = b'fixture\0' + marker.encode() + b'\0'
        self.native = hashlib.sha256(exe).hexdigest()
        package = self.make_zip('marker-package', [('YeManCC/YeManCC.exe', exe)])
        receipt = dict(zipSha256=hashlib.sha256(package.read_bytes()).hexdigest(),
                       nativeSha256=self.native, nativeBuildId=build_id)
        package.rename(delivery / 'YeManCC.zip')
        receipt_file = delivery / 'DELIVERY-VERIFIED.json'
        receipt_file.write_text(json.dumps(receipt), encoding='utf-8')
        manifest = self.manifest()
        op = json.loads(next(s.split(b'=', 1)[1] for s in manifest.splitlines() if s.startswith(b'exportOperation=')))
        running = dict(schemaVersion=1, evidenceScope=RUNNING_NATIVE_SCOPE, markerKnown=True,
                       compiledMarker=marker, writerPid=op['writerPid'],
                       writerProcessCreation100ns=op['writerProcessCreation100ns'])

        def availability(report, operation=op):
            return json.dumps(dict(exportOperation=operation, runningNativeBuild=report)).encode()

        good = availability(running)
        cases = {
            'match': ([good], 'matching-same-writer-executing-marker'),
            'disk-only': ([], 'availability-missing'),
            'duplicate': ([good, good], 'availability-member-ambiguous-or-noncanonical'),
            'swapped-op': ([availability(running, dict(op, id='37-240-2', ordinal='2'))],
                           'availability-export-operation-unqualified-or-conflict'),
            'same-pid-old-birth': ([availability(dict(running, writerProcessCreation100ns='123'))],
                                   'running-build-writer-conflict'),
            'unknown': ([availability(dict(running, markerKnown=False))], 'running-marker-unknown'),
            'malformed': ([availability(dict(running, compiledMarker=marker + '0'))], 'running-marker-invalid'),
            'other-build': ([availability(dict(running, compiledMarker=NATIVE_BUILD_MARKER + 'b' * 64))],
                            'running-marker-mismatch'),
            'bad-json': ([b'{"exportOperation":0,"exportOperation":0}'], 'availability-unreadable'),
        }
        for name, (values, _) in cases.items():
            f = self.make_zip(name, [(EXPORT_MANIFEST_NAME, manifest)] +
                              [(RUNNING_NATIVE_AVAILABILITY, value) for value in values])
            f.rename(inbox / f.name)
        f = self.make_zip('wrong-disk', [(EXPORT_MANIFEST_NAME, manifest.replace(self.native.upper().encode(), b'F' * 64)),
                                        (RUNNING_NATIVE_AVAILABILITY, good)])
        f.rename(inbox / f.name)
        targets = [('isolation', delivery)]
        routed = route_field_returns(inbox, targets, check_running_marker=True)
        rows = {Path(x['path']).stem: x for x in routed['archives']}
        for name, (_, expected) in cases.items():
            identity = rows[name]['fieldIdentity']
            self.assertEqual(identity['state'], 'matching-export-time-disk-exe')
            evidence = identity['runningNativeBuildV1']
            self.assertEqual(evidence['state'], expected, name)
            self.assertFalse(evidence['wholeLoadedImageProven'])
            self.assertFalse(evidence['fieldBehaviorProven'])
        self.assertEqual(rows['match']['fieldIdentity']['runningNativeBuildV1']['source']['sha256'],
                         hashlib.sha256(good).hexdigest())
        self.assertNotIn('fieldIdentity', rows['wrong-disk'])
        self.assertNotIn('runningMarkerScanV1', rows['wrong-disk'])
        (inbox / 'wrong-disk-copy.zip').write_bytes((inbox / 'wrong-disk.zip').read_bytes())
        for name, manifest_variant, sidecar in (
            ('disk-unreported', b'\n'.join(line for line in manifest.splitlines()
                                          if not line.startswith(b'nativeSha256=')), good),
            ('wrong-disk-old-birth', manifest.replace(self.native.upper().encode(), b'F' * 64),
             availability(dict(running, writerProcessCreation100ns='123'))),
            ('nested-only', b'', good),
        ):
            member = 'nested/' + EXPORT_MANIFEST_NAME if name == 'nested-only' else EXPORT_MANIFEST_NAME
            f = self.make_zip(name, [(member, manifest_variant), (RUNNING_NATIVE_AVAILABILITY, sidecar)])
            f.rename(inbox / f.name)
        with self.assertRaisesRegex(ValueError, 'requires running-marker verification'):
            route_field_returns(inbox, targets, scan_running_only=True)
        scan = route_field_returns(inbox, targets, check_running_marker=True, scan_running_only=True)
        explicit = [('isolation', delivery / 'YeManCC.zip', delivery / 'DELIVERY-VERIFIED.json')]
        self.assertEqual(scan, route_field_returns(inbox, [], package_targets=explicit,
                                                  check_running_marker=True, scan_running_only=True))
        with self.assertRaisesRegex(ValueError, 'duplicate delivery label'):
            route_field_returns(inbox, targets, package_targets=explicit)
        self.assertEqual(scan['reviewQueueV1'], routed['reviewQueueV1'])
        rows = {Path(x['path']).stem: x for x in scan['archives']}
        self.assertEqual(rows['wrong-disk']['state'], 'other-reported-native')
        self.assertEqual(rows['disk-unreported']['state'], 'native-digest-unreported')
        self.assertNotIn('runtimeOnlyCandidateV1', rows['wrong-disk-old-birth'])
        self.assertNotIn('runningMarkerScanV1', rows['nested-only'])
        self.assertEqual(rows['wrong-disk']['runningMarkerScanV1']['state'], 'same-writer-executing-marker-reported')
        self.assertEqual(rows['wrong-disk']['runningMarkerScanV1']['source']['sha256'], hashlib.sha256(good).hexdigest())
        queue, = scan['runtimeOnlyRoutingV1']['deliveryQueue']
        self.assertEqual(len(queue['distinctArchives']), 2)
        distinct = {frozenset(Path(p).stem for p in entry['paths']): entry for entry in queue['distinctArchives']}
        copies = distinct[frozenset(('wrong-disk', 'wrong-disk-copy'))]
        self.assertEqual(copies['zipSha256'], hashlib.sha256((inbox / 'wrong-disk.zip').read_bytes()).hexdigest())
        self.assertFalse(copies['fieldAdmissionProven'])
        self.assertEqual(copies['reportedDiskDigestState'], 'native-digest-reported')
        self.assertEqual(distinct[frozenset(('disk-unreported',))]['reportedDiskDigestState'], 'native-digest-unreported')
        self.assertEqual(sum(x['reportedExecutingMarkerState'] == 'matching-same-writer-executing-marker'
                             for x in routed['reviewQueueV1'][0]['distinctArchives']), 1)
        self.assertNotIn('expectedCompiledMarker', route_field_returns(inbox, targets)['deliveries']['isolation'])
        matched = inbox / 'match.zip'
        replaced = inbox / 'match-replacement.zip'
        replaced.write_bytes(matched.read_bytes())
        with zipfile.ZipFile(replaced, 'a') as archive:
            archive.comment = b'different ZIP with unchanged manifest and marker'

        def replace_before_identity(path, *args, **kwargs):
            if path == matched:
                replaced.replace(matched)
            return log_identity(path, *args, **kwargs)

        with patch('route_log_field_returns.log_identity', side_effect=replace_before_identity):
            rechecked = route_field_returns(inbox, targets, check_running_marker=True, scan_running_only=True)
        row = next(x for x in rechecked['archives'] if Path(x['path']) == matched)
        self.assertEqual(row['state'], 'match-not-repeatable')
        self.assertEqual(row['manifestSha256'], row['fieldIdentity']['manifestSha256'])
        self.assertNotEqual(row['markerScannedZipSha256'], row['fieldIdentity']['zipSha256'])
        self.assertNotIn(str(matched), [path for entry in rechecked['reviewQueueV1'][0]['distinctArchives']
                                       for path in entry['paths']])
        mutable = inbox / 'wrong-disk.zip'
        before = mutable.stat()
        original_sha = hashlib.sha256(mutable.read_bytes()).hexdigest()

        class ChangeAfterMarkerScan(zipfile.ZipFile):
            def __exit__(self, *exc):
                name = self.fp.name
                super().__exit__(*exc)
                if Path(name) == mutable:
                    with mutable.open('r+b') as stream:
                        stream.seek(-1, os.SEEK_END)
                        value = stream.read(1)
                        stream.seek(-1, os.SEEK_END)
                        stream.write(bytes([value[0] ^ 1]))
                    os.utime(mutable, ns=(before.st_atime_ns, before.st_mtime_ns))

        with patch('route_log_field_returns.ZipFile', ChangeAfterMarkerScan):
            drifted = route_field_returns(inbox, targets, check_running_marker=True, scan_running_only=True)
        after = mutable.stat()
        self.assertEqual((after.st_size, after.st_mtime_ns), (before.st_size, before.st_mtime_ns))
        self.assertNotEqual(hashlib.sha256(mutable.read_bytes()).hexdigest(), original_sha)
        rejected = next(row for row in drifted['archives'] if Path(row['path']) == mutable)
        self.assertEqual(rejected, dict(path=str(mutable), state='archive-changed-during-route'))
        queue, = drifted['runtimeOnlyRoutingV1']['deliveryQueue']
        self.assertNotIn(str(mutable), [path for entry in queue['distinctArchives'] for path in entry['paths']])
        self.assertIn(str(inbox / 'wrong-disk-copy.zip'),
                      [path for entry in queue['distinctArchives'] for path in entry['paths']])
        # A registered disk build and a different registered executing build
        # must not turn one archive into two independent review candidates.
        other_marker = NATIVE_BUILD_MARKER + 'b' * 64
        other_exe = b'fixture\0' + other_marker.encode() + b'\0'
        other_package = self.make_zip('other-marker-package', [('YeManCC/YeManCC.exe', other_exe)])
        other_receipt = self.directory / 'other-marker-receipt.json'
        other_receipt.write_text(json.dumps(dict(zipSha256=hashlib.sha256(other_package.read_bytes()).hexdigest(),
            nativeSha256=hashlib.sha256(other_exe).hexdigest(), nativeBuildId='b' * 64)), encoding='utf-8')
        conflict_path = inbox / 'other-build.zip'
        conflict_copy = inbox / 'other-build-copy.zip'
        conflict_copy.write_bytes(conflict_path.read_bytes())
        routed = route_field_returns(inbox, targets, package_targets=[('other', other_package, other_receipt)],
                                     check_running_marker=True, scan_running_only=True)
        self.assertEqual(routed['countsByState']['registered-disk-runtime-conflict'], 2)
        conflict, = routed['registeredDiskRuntimeConflictsV1']
        self.assertEqual(conflict, dict(zipSha256=hashlib.sha256(conflict_path.read_bytes()).hexdigest(),
            diskDeliveryLabels=['isolation'], runtimeDeliveryLabels=['other'],
            nextCheck='reconcile-export-writer-and-disk-build-before-field-review',
            highFrequency='keep-off', fieldAdmissionProven=False, paths=[str(conflict_copy), str(conflict_path)]))
        for queue in routed['reviewQueueV1'] + routed['runtimeOnlyRoutingV1']['deliveryQueue']:
            for entry in queue['distinctArchives']:
                self.assertTrue(set(entry['paths']).isdisjoint(conflict['paths']))
        receipt_file.write_text(json.dumps(dict(receipt, nativeBuildId='b' * 64)), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'embedded Native marker'):
            route_field_returns(inbox, targets, check_running_marker=True)

    def test_legacy_package_marker_requires_pinned_sidecar_and_embedded_exe(self):
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_AVAILABILITY, RUNNING_NATIVE_SCOPE
        from route_log_field_returns import packaged_marker_reference
        inbox = self.package.parent / 'legacy-inbox'
        inbox.mkdir()
        delivery = self.package.parent / 'legacy-delivery'
        delivery.mkdir()
        build_id = 'a' * 64
        marker = NATIVE_BUILD_MARKER + build_id
        exe = b'fixture\0' + marker.encode() + b'\0'
        self.native = hashlib.sha256(exe).hexdigest()
        manifest = self.manifest()
        op = json.loads(next(s.split(b'=', 1)[1] for s in manifest.splitlines() if s.startswith(b'exportOperation=')))
        report = dict(schemaVersion=1, evidenceScope=RUNNING_NATIVE_SCOPE, markerKnown=True,
                      compiledMarker=marker, writerPid=op['writerPid'],
                      writerProcessCreation100ns=op['writerProcessCreation100ns'])
        field = self.make_zip('legacy-runtime-only', [
            (EXPORT_MANIFEST_NAME, manifest.replace(self.native.upper().encode(), b'F' * 64)),
            (RUNNING_NATIVE_AVAILABILITY, json.dumps(dict(exportOperation=op, runningNativeBuild=report)))])
        field.rename(inbox / field.name)
        sidecar = dict(schema='ymcc.native-build-identity.v1', nativeBuildId=build_id, nativeSha256=self.native)
        good = json.dumps(sidecar).encode()
        name = r'YeManCC\native-build-identity.json'
        for docs, state in (
            ([], 'packaged-marker-sidecar-missing'),
            ([(name, good)], 'verified-package-sidecar-and-embedded-exe'),
            ([(name, good), (name.replace(chr(92), '/').upper(), good)], 'packaged-marker-sidecar-ambiguous-or-over-budget'),
            ([(name, b'x' * 16385)], 'packaged-marker-sidecar-ambiguous-or-over-budget'),
            ([(name, b'{"schema":0,"schema":1}')], 'packaged-marker-sidecar-unreadable'),
            ([(name, json.dumps(dict(sidecar, nativeSha256='f' * 64)))], 'packaged-marker-sidecar-identity-unqualified'),
            ([(name, json.dumps(dict(sidecar, nativeBuildId='b' * 64)))], 'packaged-marker-not-verified-in-exe'),
        ):
            with self.subTest(state=state):
                package = self.make_zip('legacy-package', [('YeManCC/YeManCC.exe', exe), *docs])
                pin = dict(zipSha256=hashlib.sha256(package.read_bytes()).hexdigest(), nativeSha256=self.native)
                package.replace(delivery / 'YeManCC.zip')
                (delivery / 'DELIVERY-VERIFIED.json').write_text(json.dumps(pin), encoding='utf-8')
                targets = [('legacy', delivery)]
                routed = route_field_returns(inbox, targets, check_running_marker=True, scan_running_only=True)
                ref = routed['deliveries']['legacy']['packagedMarkerReferenceV1']
                self.assertEqual(ref['state'], state)
                queue = routed['runtimeOnlyRoutingV1']
                if state == 'verified-package-sidecar-and-embedded-exe':
                    self.assertEqual(ref['source']['sha256'], hashlib.sha256(good).hexdigest())
                    self.assertEqual(ref['marker'], marker)
                    self.assertEqual(queue['deliveriesWithoutVerifiedMarker'], [])
                    self.assertEqual(len(queue['deliveryQueue'][0]['distinctArchives']), 1)
                    off = route_field_returns(inbox, targets, check_running_marker=True)
                    self.assertNotIn('expectedCompiledMarker', off['deliveries']['legacy'])
                    self.assertEqual(packaged_marker_reference(delivery / 'YeManCC.zip', pin, ('0' * 64, self.native))['state'],
                                     'packaged-marker-zip-changed')
                else:
                    self.assertEqual(queue['deliveriesWithoutVerifiedMarker'], ['legacy'])
                    self.assertEqual(queue['deliveryQueue'][0]['distinctArchives'], [])
                self.assertEqual(routed['reviewQueueV1'][0]['distinctArchives'], [])

    def test_win5_single_routes_available_low_frequency_evidence_without_pair(self):
        row = b'{"eventName":"hc-operation.timeout","operation":"fixture-op","details":{"operation":"fixture-op","timeoutSeconds":15}}\n'
        field = self.make_zip('first-off', [(EXPORT_MANIFEST_NAME, self.manifest()), ('fan-host-fault.log', row)])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True)
        self.assertEqual(report['state'], 'candidate-win5-single-export')
        self.assertEqual(report['retainedLaneQualification'], 'candidate-only')
        self.assertNotIn('retainedPairDeltaV1', report)
        lanes = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        timeout, = lanes['fan-host-fault.log']['fanTimeoutEvidenceVolumeV1']['groups']
        self.assertEqual(timeout['example']['line'], 1)
        self.assertEqual(lanes['virtual-gamepad-samples.log']['state'], 'missing-member')

    def test_off_arm_keeps_resident_hidhide_receipts_separate_from_detail_mirrors(self):
        events = ('input-host-late-hide-decision', 'hidhide-cli-writer', 'hidhide.unplugged-unhide')
        rows = [dict(event=event, pid=37, writerProcessCreation100ns='134409080606891189') for event in events]
        data = b''.join((json.dumps(row) + '\n').encode() for row in rows)
        field = self.make_zip('off-hidhide', [(EXPORT_MANIFEST_NAME, self.manifest()),
            ('native-lifecycle.log.1', data), ('native-detail.log', data)])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True)
        self.assertEqual(report['state'], 'candidate-win5-single-export')
        lanes = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        selected = lanes['native-lifecycle.log.1']['selectedNativeReceipts']
        self.assertEqual({g['event']: g['example']['line'] for g in selected},
                         {event: index for index, event in enumerate(events, 1)})
        self.assertEqual(lanes['native-detail.log']['selectedNativeReceipts'], [])
        self.assertEqual(lanes['virtual-gamepad.log']['state'], 'missing-member')

    def test_staged_receipt_operation_conflict_keeps_raw_candidate_but_withholds_copy(self):
        manifest = self.manifest()
        operation = json.loads(next(line.split('=', 1)[1] for line in manifest.decode('utf-8-sig').splitlines()
                                    if line.startswith('exportOperation=')))
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        active = 'native-lifecycle.log'
        fact = dict(schemaVersion=1, pid=37, writerProcessCreation100ns='134409080606891189', time=start,
                    event='display-topology-request-result', stage='invalid-request', topologyReadbackVerified=False,
                    osSubmitted=False, osResult=None, requestedTopology=None)
        row = (json.dumps(fact) + '\n').encode()
        attempt = dict(schema=1, scope='ordinary-export-staging-attempt;diagnostic-only', attempt=2, maxAttempts=2,
                       exportOperation=operation)
        for label, extra, binding in (
            ('legacy', {}, 'not-reported'), ('matching', {'archiveAttemptContext': attempt}, 'same-reported-operation'),
            ('conflict', {'archiveAttemptContext': dict(attempt, exportOperation=dict(operation, id='37-240-2', ordinal='2'))}, None),
            ('invalid', {'archiveAttemptContext': None}, None),
        ):
            with self.subTest(label=label):
                receipt = dict(schemaVersion=1, evidenceScope='actual-staged-files',
                               files=[dict(entry=active, originalBytesRetained=True, bytes=len(row))], **extra)
                field = self.make_zip('stage-' + label, [(EXPORT_MANIFEST_NAME, manifest), (active, row),
                    ('log-export-snapshot.json', json.dumps(receipt))])
                result = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           topology_local_window=parse_device_local_window(start, end))
                self.assertEqual(result['state'], 'candidate-win5-single-export')
                view = result['displayTopologyLocalWindowV1']
                stage = view['stagedReceipt']
                if binding is None:
                    self.assertEqual(stage['state'], 'operation-unqualified-or-differs')
                    self.assertEqual(view['state'], 'inconclusive-retained-evidence')
                else:
                    self.assertEqual((stage['state'], stage['operationBinding']), ('selected', binding))
                    self.assertEqual(view['state'], 'one-retained-candidate')
                member = next(m for m in result['retainedLaneEvidenceV1']['members'] if m['member'] == active)
                raw, = member['displayTopologyLocalWindowV1']['inWindowRows']
                self.assertEqual(raw['location']['rawLineSha256'], hashlib.sha256(row).hexdigest())
                self.assertEqual(member['exportMemberPresenceV1'].get('stagedZipSizeComparison'),
                                 'same-size' if binding else None)

    def test_queue_field_coverage_separates_executable_strings_and_snapshot(self):
        from route_log_field_returns import _queue_field_coverage
        package=dict(sensorDetailEnabledV1=True,contextEvictionsV1=False,
                     contextEvictionsClearedV1=False,gyroStatusDueV1=True,gyroLastGateOffOrdinalV1=True,evictionBatchesV1=True,neptuneEvictedFoldsV1=True,queueStartupResetV1=True,neptuneSlotsEvictedV1=True,evictionNoticeFailuresV1=True)
        motion=dict(queueState='observed',queueSnapshotV1=dict(sensorDetailEnabledV1=False,
                    contextEvictionsV1=dict(pendingSlots=0,drainedSlots=0)))
        view=_queue_field_coverage(motion,package)
        self.assertEqual(view['reported'],['sensorDetailEnabledV1','contextEvictionsV1'])
        self.assertEqual(view['packageStringOnly'],['gyroStatusDueV1','gyroLastGateOffOrdinalV1','evictionBatchesV1','neptuneEvictedFoldsV1','queueStartupResetV1','neptuneSlotsEvictedV1','evictionNoticeFailuresV1'])
        self.assertEqual(view['snapshotOnly'],['contextEvictionsV1'])
        self.assertEqual(view['neitherObserved'],['contextEvictionsClearedV1'])
        self.assertNotIn('packageStringOnly',_queue_field_coverage(dict(motion,queueState='queue-unverified'),package))
        self.assertNotIn('packageStringOnly',_queue_field_coverage({},package))

    def test_motion_gate_history_is_not_a_sensor_or_gyro_history(self):
        from route_log_field_returns import classify_manifest
        first='2026-12-24T12:00:05.000 on settings-load pid=37'
        last='2026-12-24T12:00:04.000 off logs.domainSetEnabled pid=37'
        def read(label,detail=OFF_FIELDS,gyro=b'domainLogsGyro=1\n',history=timeline(first,last),foreign=False):
            manifest=self.manifest(detail=detail+gyro+history)
            op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
            if foreign:
                op.update(id='37-240-2',ordinal='2')
            data=dict(schemaVersion=1,files=[],exportOperation=op,detailEnabled=True,gyroDetailEnabled=True,
                      evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            path=self.make_zip('gate-motion-'+label,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(data)),('gyro-motion.log',b'not read')])
            return classify_manifest(path,marker_targets={})['motionIntakeV1']['exportGatesV1']
        result=read('both')
        self.assertEqual(result['virtual']['comparison'],'disagrees')
        self.assertEqual(result['gyro']['comparison'],'agrees')
        history=result['virtualTimeline']
        self.assertEqual(history['observations'],2)
        self.assertEqual((history['first']['value'],history['last']['value']),('on','off'))
        self.assertLess(history['first']['line'],history['last']['line'])
        self.assertEqual(history['exportSettingsComparison'],'agrees')
        self.assertNotIn('virtualTimeline',result['gyro'])
        self.assertEqual(read('foreign',foreign=True)['virtual']['comparison'],'unverified')
        self.assertEqual(read('repeat',gyro=b'domainLogsGyro=1\ndomainLogsGyro=1\n')['gyro']['manifest'],'ambiguous')
        self.assertEqual(read('omit',gyro=b'')['gyro']['comparison'],'unverified')
        self.assertEqual(read('bad',gyro=b'domainLogsGyro=True\n')['gyro']['manifest'],'invalid')
        self.assertEqual(read('invalid',history=timeline(first,first))['virtualTimeline']['state'],'repeated-state')
        self.assertEqual(read('pid',history=timeline(first.replace('37','38')))['virtualTimeline']['state'],'process-id-mismatch')
        self.assertEqual(read('duplicate',detail=ON_FIELDS+ON_FIELDS)['virtual']['comparison'],'unverified')

    def test_motion_host_inventory_does_not_imply_binding(self):
        from route_log_field_returns import classify_manifest
        path=self.make_zip('motion-host',[(EXPORT_MANIFEST_NAME,self.manifest()),
            ('input-host-signal.log.previous',b'\xff'),('input-host-signal.log.1',b''),
            ('INPUT-HOST-SIGNAL.LOG',b'unread'),('nested/input-host-signal.log.prev',b'unread'),
            ('virtual-adaptation-session.jsonl',b'\xff')])
        view=classify_manifest(path,marker_targets={})['motionIntakeV1']
        self.assertEqual(view['members'],dict(hostSignals={'input-host-signal.log.previous':'listed',
            'input-host-signal.log.1':'empty','input-host-signal.log':'ambiguous'},
            hostWitnessSession={'virtual-adaptation-session.jsonl':'listed'}))

    def test_router_rotation_gap_requires_discovery_copy_and_absent_member(self):
        from route_log_field_returns import classify_manifest
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        base='input-capture.jsonl'
        name=base+'.prev'
        ctx=dict(schema=1,scope='ordinary-export-staging-attempt;diagnostic-only',attempt=1,maxAttempts=2,exportOperation=op)
        copy=dict(schema=1,scope='original-shared-copy-calls-only',stage='source-open',sourceSizeKnown=False,
                  sourceBytesAtOpen=None,successfulReadBytes=0,successfulWriteBytes=0,readCalls=0,writeCalls=0,
                  destinationCreated=False,copyComplete=False,sourceStabilityProven=False,durableWriteProven=False,
                  resourceReturnProven=False)
        def read(tag,names=(base,name),extra=(),repeat=False,context=ctx,**patch):
            a=dict(schemaVersion=1,files=[dict(name=n,present=True) for n in names],exportOperation=op,
                   evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            row=dict(entry=name,status='rotated-log-disappeared-before-snapshot',originalBytesRetained=False,
                     copyObservation=copy,win32Error=2)
            row.update(patch)
            s=dict(schemaVersion=1,files=[row]* (2 if repeat else 1),evidenceScope='actual-staged-files',
                   archiveAttemptContext=context)
            path=self.make_zip('gap-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(a)),('log-export-snapshot.json',json.dumps(s)),*extra])
            view=classify_manifest(path,marker_targets={})['archiveAttemptV1']
            return view.get('rotatedSourceGapsV1',{}).get('files',{}).get(name)
        self.assertEqual(read('ok'),dict(state='discovered-then-open-missing',lane='detail',
            discoveryRow=1,baseDiscoveryRow=0,snapshotRow=0,win32Error=2))
        self.assertEqual(read('base',(name,))['state'],'discovery-unverified')
        self.assertEqual(read('alias',extra=[(name.upper(),b'x')])['state'],'directory-conflict')
        self.assertEqual(read('bad',win32Error=True)['state'],'unqualified')
        self.assertEqual(read('copy',copyObservation=dict(copy,readCalls=1))['state'],'unqualified')
        self.assertEqual(read('duplicate',repeat=True)['state'],'unqualified')
        self.assertIsNone(read('foreign',context=dict(ctx,exportOperation=dict(op,writerProcessCreation100ns='123'))))

    def test_router_archive_retry_requires_same_operation_and_prior_failure(self):
        from route_log_field_returns import classify_manifest
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        prior=dict(schema=1,scope='previous-attempt-only;not-current-export-outcome',attempt=1,
                   reason='promote-failed',win32Error=32,cleanupOk=False,temporaryRemoveError=32,stagingRemoveError=32)
        def read(tag,attempt=2,previous=prior,stamp=op,available=op):
            a=dict(schemaVersion=1,files=[],exportOperation=available,
                   evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            s=dict(schemaVersion=1,files=[],evidenceScope='actual-staged-files')
            if attempt is not None:
                s['archiveAttemptContext']=dict(schema=1,scope='ordinary-export-staging-attempt;diagnostic-only',
                    attempt=attempt,maxAttempts=2,exportOperation=stamp)
            if previous is not None:
                s['previousArchiveAttempt']=previous
            path=self.make_zip('retry-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(a)),('log-export-snapshot.json',json.dumps(s))])
            return classify_manifest(path,marker_targets={}).get('archiveAttemptV1')
        view=read('bound')
        self.assertFalse(view['currentExportOutcomeProven'] or view['failureCauseExternallyVerified'])
        self.assertEqual(view['previousAttempt']['reason'],'promote-failed')
        self.assertFalse(view['previousAttempt']['cleanupOk'])
        self.assertEqual(read('legacy',None),dict(state='context-missing'))
        self.assertEqual(read('bool',True),dict(state='context-invalid-fields'))
        self.assertEqual(read('first',1)['previousState'],'previous-attempt-conflicts-with-context')
        self.assertEqual(read('absent',previous=None)['previousState'],'missing')
        self.assertNotIn('previousAttempt',read('invalid',previous=dict(prior,cleanupOk=True)))
        self.assertEqual(read('private',previous=dict(prior,reason='private'))['previousAttempt']['reason'],'unclassified')
        other=dict(op,writerProcessCreation100ns='123')
        self.assertEqual(read('other',stamp=other),dict(state='operation-mismatch'))
        self.assertIsNone(read('foreign',available=other))

    def test_router_update_discovery_and_staging_without_body_reads(self):
        from route_log_field_returns import classify_manifest
        from unittest.mock import patch
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        active='native-lifecycle.log'
        detail='native-detail.log'
        context=dict(schema=1,scope='ordinary-export-staging-attempt;diagnostic-only',attempt=1,maxAttempts=2,
                     exportOperation=op)
        discovery=[dict(name=active,present=True),dict(name=detail,present=False,
                   missingReason='not-created-or-not-retained',statusErrorCode=2)]
        staged=dict(entry=active,originalBytesRetained=True,bytes=3,format='json-lines',
                    status='inspected',inspectionScope='retained-file-only',
                    endsWithNewline=False,partialOrInvalidTrailingRecord=True,oversizeTrailingRecordNotParsed=1)
        def scan(label,items=(),ctx=context,operation=op):
            a=dict(schemaVersion=1,files=discovery,exportOperation=operation,
                   evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            s=dict(schemaVersion=1,files=[staged],archiveAttemptContext=ctx,evidenceScope='actual-staged-files')
            path=self.make_zip('update-discovery-'+label,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(a)),('log-export-snapshot.json',json.dumps(s)),*items])
            original=zipfile.ZipFile.open
            calls=[]
            def traced(z,member,*args,**kw):
                name=getattr(member,'filename',member)
                calls.append(name)
                return original(z,member,*args,**kw)
            with patch.object(zipfile.ZipFile,'open',traced):
                result=classify_manifest(path,marker_targets={})
            self.assertNotIn(active,calls)
            self.assertLessEqual(calls.count('log-export-snapshot.json'),1)
            return result.get('updateIntakeV1',{}).get('nativeDiscoveryV1')
        missing=scan('no-members')
        self.assertEqual(missing['files'][active]['packed'],'missing')
        self.assertEqual(missing['files'][detail]['discovery'],'notCreatedOrNotRetained')
        self.assertNotIn('directorySizeMatches',missing['stagingV1']['files'][active])
        view=scan('truncated',[(active,b'{}'),('native-lifecycle.1.log',b'old')])
        self.assertEqual(view['files'][active+'.1']['packed'],'missing')
        copy=view['stagingV1']['files'][active]
        self.assertFalse(copy['directorySizeMatches'])
        self.assertEqual(copy['reportedTailV1'],dict(endsWithNewline=False,partialOrInvalidTrailingRecord=True))
        alias=scan('alias',[(active,b'abc'),(active.upper(),b'abc')])
        self.assertEqual(alias['files'][active]['packed'],'ambiguous')
        self.assertNotIn('directorySizeMatches',alias['stagingV1']['files'][active])
        self.assertEqual(scan('wrong-snapshot',ctx=None)['stagingV1']['state'],'operation-unverified')
        self.assertIsNone(scan('wrong-availability',operation=dict(op,writerProcessCreation100ns='999')))

    def test_motion_host_discovery_is_bound_and_independent_of_zip(self):
        from route_log_field_returns import classify_manifest
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='input-host-signal.log'
        def scan(label,files,operation=op):
            data=dict(exportOperation=operation,schemaVersion=1,files=files,
                      evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            path=self.make_zip('signal-'+label,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(data)),(name+'.1',b'')])
            return classify_manifest(path,marker_targets={})['motionIntakeV1'].get('hostSignalDiscoveryV1')
        present=dict(name=name,present=True)
        absent=dict(name=name+'.1',present=False,missingReason='not-created-or-not-retained',statusErrorCode=2)
        error=dict(name=name+'.prev',present=False,missingReason='file-status-error',statusErrorCode=5)
        files=scan('bound',[present,absent,error])['files']
        self.assertEqual(files[name],dict(packed='missing',discovery='present',fileRowIndex=0))
        self.assertEqual(files[name+'.1'],dict(packed='empty',discovery='notCreatedOrNotRetained',fileRowIndex=1))
        self.assertEqual(files[name+'.prev']['discovery'],'statusError')
        self.assertEqual(files[name+'.previous']['discovery'],'unreported')
        self.assertEqual(scan('alias',[present,dict(present,name=name.upper())])['files'][name]['discovery'],'ambiguous')
        self.assertEqual(scan('bool',[dict(present,present=1)])['files'][name]['discovery'],'invalid')
        self.assertIsNone(scan('foreign',[present],dict(op,writerProcessCreation100ns='999')))

    def test_motion_host_staging_requires_operation_and_unique_rows(self):
        from route_log_field_returns import classify_manifest
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='input-host-signal.log'
        availability=dict(exportOperation=op,schemaVersion=1,files=[dict(name=name,present=True)],
                          evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
        context=dict(schema=1,scope='ordinary-export-staging-attempt;diagnostic-only',attempt=1,maxAttempts=2,
                     exportOperation=op)
        copy=dict(schema=1,scope='original-shared-copy-calls-only',stage='copied',sourceSizeKnown=True,
                  sourceBytesAtOpen=3,successfulReadBytes=3,successfulWriteBytes=3,readCalls=1,writeCalls=1,
                  destinationCreated=True,copyComplete=True,sourceStabilityProven=False,durableWriteProven=False,
                  resourceReturnProven=False)
        row=dict(entry=name,originalBytesRetained=True,bytes=3,copyObservation=copy)
        def scan(label,rows,ctx=context,extra=()):
            doc=dict(schemaVersion=1,evidenceScope='actual-staged-files',archiveAttemptContext=ctx,files=rows)
            path=self.make_zip('host-copy-'+label,[(EXPORT_MANIFEST_NAME,manifest),(name,b'abc'),
                ('log-export-availability.json',json.dumps(availability)),('log-export-snapshot.json',json.dumps(doc)),*extra])
            return classify_manifest(path,marker_targets={})['motionIntakeV1']['hostSignalDiscoveryV1']['stagingV1']
        good=scan('ok',[row])['files']
        self.assertTrue(good[name]['directorySizeMatches'] and good[name]['writeSizeMatches'])
        self.assertEqual(good[name+'.1']['state'],'not-listed')
        changed=scan('size',[dict(row,bytes=2)])['files'][name]
        self.assertFalse(changed['directorySizeMatches'])
        self.assertNotEqual(changed['copyState'],'reported-complete')
        self.assertNotIn('writeSizeMatches',changed)
        self.assertEqual(scan('alias',[row,dict(row,entry=name.upper())])['files'][name]['state'],'ambiguous')
        self.assertNotIn('directorySizeMatches',scan('zip',[row],extra=[(name.upper(),b'abc')])['files'][name])
        self.assertEqual(scan('bad',[dict(row,bytes=True)])['files'][name]['state'],'unverified')
        self.assertEqual(scan('retired',[dict(row,originalBytesRetained=False)])['files'][name]['state'],'not-retained')
        other=dict(context,exportOperation=dict(op,ordinal='2',id='37-240-2'))
        self.assertEqual(scan('foreign',[row],other),dict(state='operation-unverified'))

    def test_motion_capture_discovery_separates_active_and_rotated_source_open(self):
        from route_log_field_returns import classify_manifest
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='input-capture.jsonl'
        prev=name+'.prev'
        availability=dict(exportOperation=op,schemaVersion=1,files=[dict(name=n,present=True) for n in (name,prev)],
                          evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
        copy=dict(schema=1,scope='original-shared-copy-calls-only',stage='copied',sourceSizeKnown=True,
                  sourceBytesAtOpen=3,successfulReadBytes=3,successfulWriteBytes=3,readCalls=1,writeCalls=1,
                  destinationCreated=True,copyComplete=True,sourceStabilityProven=False,durableWriteProven=False,
                  resourceReturnProven=False,inputCaptureWriterBoundary='captured-under-writer-lock')
        def scan(tag,items,operation=op):
            ctx=dict(schema=1,scope='ordinary-export-staging-attempt;diagnostic-only',attempt=1,maxAttempts=2,
                     exportOperation=operation)
            doc=dict(schemaVersion=1,evidenceScope='actual-staged-files',archiveAttemptContext=ctx,
                     files=[dict(entry=n,originalBytesRetained=True,bytes=3,copyObservation=copy) for n in (name,prev)])
            path=self.make_zip('capture-copy-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(availability)),('log-export-snapshot.json',json.dumps(doc)),*items])
            return classify_manifest(path,marker_targets={})['motionIntakeV1']['captureDiscoveryV1']
        files=scan('both',[(name,b'abc'),(prev,b'xy')])['stagingV1']['files']
        self.assertEqual(files[name]['sourceOpenBoundaryV1'],'captured-under-writer-lock')
        self.assertTrue(files[name]['directorySizeMatches'] and files[name]['writeSizeMatches'])
        self.assertFalse(files[prev]['directorySizeMatches'])
        self.assertNotIn('sourceOpenBoundaryV1',files[prev])
        empty=scan('missing',[])
        self.assertEqual(empty['files'][name]['packed'],'missing')
        self.assertEqual(empty['files'][name]['discovery'],'present')
        self.assertNotIn('directorySizeMatches',empty['stagingV1']['files'][name])
        alias=scan('alias',[(name,b'abc'),(name.upper(),b'xyz')])
        self.assertNotIn('directorySizeMatches',alias['stagingV1']['files'][name])
        self.assertEqual(scan('foreign',[],dict(op,writerProcessCreation100ns='123'))['stagingV1']['state'],
                         'operation-unverified')

    def test_motion_volume_separates_legacy_periodic_and_ambiguous_slots(self):
        from route_log_field_returns import classify_manifest
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        name='gyro-motion-samples.log'
        ctx=dict(schema=1,scope='ordinary-export-staging-attempt;diagnostic-only',attempt=1,maxAttempts=2,
                 exportOperation=op)
        a=dict(exportOperation=op,schemaVersion=1,files=[dict(name=name,present=True)],
               evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
        copy=dict(schema=1,scope='original-shared-copy-calls-only',stage='copied',sourceSizeKnown=True,
                  sourceBytesAtOpen=3,successfulReadBytes=3,successfulWriteBytes=3,readCalls=1,writeCalls=1,
                  destinationCreated=True,copyComplete=True,sourceStabilityProven=False,durableWriteProven=False,
                  resourceReturnProven=False,gyroMotionSamplesWriterBoundary='captured-under-writer-lock')
        s=dict(schemaVersion=1,evidenceScope='actual-staged-files',archiveAttemptContext=ctx,
               files=[dict(entry=n,originalBytesRetained=True,bytes=3,copyObservation=copy) for n in (name,name+'.1')])
        path=self.make_zip('motion-volume',[(EXPORT_MANIFEST_NAME,manifest),
            ('log-export-availability.json',json.dumps(a)),('log-export-snapshot.json',json.dumps(s)),
            (name,b'abc'),(name+'.1',b'xy'),('gyro-motion.log',b'legacy'),('input-capture.jsonl.prev',b'old'),
            ('virtual-gamepad.log',b''),('virtual-gamepad-samples.log',b'perf'),
            ('virtual-gamepad-frames.log',b'frame'),('VIRTUAL-GAMEPAD-FRAMES.LOG',b'alias')])
        v=classify_manifest(path,marker_targets={})['motionIntakeV1']
        lanes=v['laneVolumeV1']['byRole']
        self.assertEqual(lanes['periodic-status'],dict(activeBytes=3,rotatedBytes=2,rotatedMembers=1,
            ambiguousMembers=0,lengthMatchedCopies=1,lengthConflicts=1))
        self.assertEqual(lanes['events-or-legacy-mixed']['activeBytes'],6)
        self.assertEqual(lanes['virtual-events-or-legacy-mixed']['activeBytes'],0)
        self.assertEqual(lanes['virtual-performance-samples']['activeBytes'],4)
        self.assertEqual(lanes['virtual-periodic-frames']['ambiguousMembers'],1)
        self.assertIsNone(lanes['virtual-periodic-frames']['activeBytes'])
        self.assertIsNone(lanes['frame-detail-and-events']['activeBytes'])
        staged=v['domainDiscoveryV1']['stagingV1']['files']
        self.assertEqual(staged[name]['sourceOpenBoundaryV1'],'captured-under-writer-lock')
        self.assertNotIn('sourceOpenBoundaryV1',staged[name+'.1'])

    def test_motion_session_inventory_without_host_signals(self):
        from route_log_field_returns import classify_manifest
        name='virtual-adaptation-session.jsonl'
        for label,items,state in [
                ('only',[(name,bytes([255]))],'listed'),
                ('empty',[(name,b'')],'empty'),
                ('case',[(name.upper(),b'x')],'ambiguous'),
                ('alias',[(name,b'x'),(name.upper(),b'y')],'ambiguous')]:
            path=self.make_zip('motion-session-'+label,[(EXPORT_MANIFEST_NAME,self.manifest()),
                ('nested/input-host-signal.log',b'x'),*items])
            view=classify_manifest(path,marker_targets={})['motionIntakeV1']
            self.assertEqual(view['members'],dict(hostWitnessSession={name:state}))
            self.assertNotIn('motionIntakeV1',classify_manifest(path))

    def test_motion_io_intake_without_opening_capture_or_requiring_queue(self):
        from route_log_field_returns import classify_manifest
        from log_lane_audit_selftest import AuditTests
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        def read(case):
            data=AuditTests.capture_failure_receipt()
            data.update(exportOperation=op,schemaVersion=1,files=[],
                        evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            io=data['inputCaptureLogFailureEvidence']
            io['rotationV1']=dict(replaced=1,closeFailures=0,replaceFailures=8,lastAttemptFailed=False,
                                  lastFailure=dict(stage='replace',tickMs=100,win32Error=32))
            io['rotationRetryV1']=dict(firstFailureTickMs=100,failedAttempts=1,sharingFailures=1,
                                       successStartTickMs=1150)
            io['first']['private']='private'
            if case=='pid':
                io['writerPid']=38
            if case=='birth':
                data['exportOperation']=dict(op,writerProcessCreation100ns='123')
            if case=='bad':
                io['last']['tickMs']=True
            entries=[(EXPORT_MANIFEST_NAME,manifest),('log-export-availability.json',json.dumps(data))]
            if case!='missing':
                entries.append(('input-capture.jsonl',b'not parsed'))
            if case=='alias':
                entries.append(('LOG-EXPORT-AVAILABILITY.JSON',json.dumps(data)))
            path=self.make_zip('motion-io-'+case,entries)
            orig=zipfile.ZipFile.open
            def traced(archive,name,*args,**kwargs):
                self.assertIn(getattr(name,'filename',name),(EXPORT_MANIFEST_NAME,'log-export-availability.json'))
                return orig(archive,name,*args,**kwargs)
            with patch.object(zipfile.ZipFile,'open',traced):
                return classify_manifest(path,marker_targets={})['motionIntakeV1'].get('inputCaptureIoV1')
        io=read('ok')
        self.assertEqual(read('missing'),io)
        self.assertEqual(io['rotationTimingV1']['lastFailureFromStartMs'],-140)
        self.assertEqual(io['rotationRetryV1']['lastFailureToSuccessStartMs'],1050)
        self.assertFalse(io['writerLifetimeKnown'] or io['durableDeliveryProven'])
        self.assertNotIn('private',json.dumps(io))
        self.assertNotIn('rotationBoundary',io)
        for case in ('alias','birth','pid','bad'):
            self.assertIsNone(read(case),case)

    def test_motion_intake_binds_gates_but_does_not_admit_directory_entries(self):
        from route_log_field_returns import classify_manifest
        manifest=self.manifest()
        op=json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
        q=dict(writerPid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'],
               schema='ymcc.input-capture-queue-export/2',writerLifetimeKnown=True,
               scope='current-Native-queue-and-drain-batches;not-row-completion-or-file-delivery',
               snapshotTickKnown=True,snapshotTickMs=241,capacityRows=256,queuedRows=0,pendingSignal=False,
               activeDrainBatches=0,drainBatchesStarted=20,rowsTakenByDrains=600,evictionsTakenByDrains=553,
               evictionsSinceLastDrainOrReset=0,drainCounterLimit=2**53-1,drainCounterSaturated=False,
               queueDrainedByExport=False,atomicWithStreamFlushOrFileCopy=False,completeDeliveryProven=False,
               evictionCounterIsLifetimeHistory=False,detachedRowsKnown=False,counterSaturationProtected=False,
               sensorDetailEnabledV1=False,detachedRows=None)
        def read(label,queue=q,operation=op):
            data=dict(exportOperation=operation,inputCaptureQueueEvidence=queue,schemaVersion=1,files=[],
                      detailEnabled=True,gyroDetailEnabled=True,evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            path=self.make_zip('motion-'+label,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(data)),('input-capture.jsonl.prev',b''),
                ('gyro-motion-samples.log.previous',b'not parsed'),('nested/gyro-motion.log',b'not read'),
                ('virtual-gamepad-samples.log.1',b'not parsed'),('virtual-gamepad-samples.log.pending',b'ignore'),
                ('virtual-gamepad-frames.log',b'data'),('VIRTUAL-GAMEPAD-FRAMES.LOG',b'data')])
            return classify_manifest(path,marker_targets={})['motionIntakeV1']
        view=read('ok')
        self.assertEqual(view['members'],dict(capture={'input-capture.jsonl.prev':'empty'},
            status={'gyro-motion-samples.log.previous':'listed'},performanceSamples={'virtual-gamepad-samples.log.1':'listed'},
            periodicFrames={'virtual-gamepad-frames.log':'ambiguous'}))
        self.assertEqual(view['detailGatesV1']['comparison'],'differ')
        self.assertEqual(view['detailGatesV1']['sensor'],'off')
        legacy=view['queueSnapshotV1']
        self.assertEqual(legacy['queuedRows'],0)
        self.assertEqual(legacy['evictionsTakenByDrains'],553)
        self.assertIs(legacy['pendingSignal'],False)
        for key in ('contextEvictionsV1','contextEvictionsClearedV1','queueClearV1'):
            self.assertNotIn(key,legacy)
        from log_lane_audit import CAPTURE_DRAIN_FAILURE_KEYS
        full=dict(q,evictionsSinceLastDrainOrReset=3,queuedRows=256,pendingSignal=True,evictionBatchesV1=dict(affected=3,peakSlots=324),
                  contextEvictionsV1=dict(pendingSlots=2,drainedSlots=0),contextEvictionsClearedV1=1,
                  neptuneEvictedFoldsV1=dict(drained=17,cleared=0,startupReset=0),
                  queueStartupResetV1=dict(resets=1,queuedRowsRemoved=256,queuedEvictionsRemoved=2,contextSlotsRemoved=1),
                  evictionNoticeFailuresV1=dict.fromkeys(CAPTURE_DRAIN_FAILURE_KEYS[:-1],0),
                  neptuneSlotsEvictedV1=2,neptuneTailCopiesV1=0,neptunePackingV1=dict(queuedSlots=2,foldedOffers=17),
                  neptuneExtraCopiesDroppedV1=0,
                  queueClearV1=dict(clears=1,queuedEvictionsRemoved=2,queuedRowsRemoved=256,
                                    takenRowsSkipped=0,takenDropNoticesSkipped=0),
                  drainFailuresV1=dict.fromkeys(CAPTURE_DRAIN_FAILURE_KEYS,0))
        full_view=read('full',full)
        observed=full_view['queueSnapshotV1']
        self.assertNotIn('drainOutcomeV1',view)
        self.assertEqual(full_view['drainOutcomeV1']['totals']['appendReturnedWithoutError'],600)
        active=read('in-flight',dict(full,activeDrainBatches=1))['drainOutcomeV1']
        self.assertEqual(active['comparison'],'active-batches-unsettled')
        self.assertNotIn('totals',active)
        self.assertEqual(full_view['noticeOutcomeV1']['returnedWithoutError'],3)
        failed=dict(full['evictionNoticeFailuresV1'],**{'stream-write':1})
        skipped=dict(full['queueClearV1'],takenDropNoticesSkipped=1)
        outcome=read('outcomes',dict(full,queueClearV1=skipped,evictionNoticeFailuresV1=failed))['noticeOutcomeV1']
        self.assertEqual((outcome['returnedWithoutError'],outcome['failed'],outcome['skippedByClear']),(1,1,1))
        self.assertNotIn('returnedWithoutError',read('active-drop',dict(full,activeDrainBatches=1))['noticeOutcomeV1'])
        balance=full_view['slotBalanceV1']
        self.assertEqual(balance['totals'],dict(physicalPushes=1928,evictedSlots=560,neptuneSlots=2,
                                                otherSlots=1926,foldedOffers=17))
        self.assertEqual(balance['evictionSourcesV1']['totals'],dict(neptuneSlots=2,otherSlots=558,neptuneExtraOffers=17))
        self.assertNotIn('slotBalanceV1',view)
        self.assertNotIn('evictionSourcesV1',read('legacy-source',{k:v for k,v in full.items()
            if k!='neptuneSlotsEvictedV1'})['slotBalanceV1'])
        for key in ('snapshotTickMs','capacityRows','queuedRows','activeDrainBatches','evictionsSinceLastDrainOrReset',
                    'evictionsTakenByDrains','contextEvictionsV1','contextEvictionsClearedV1','queueClearV1','evictionBatchesV1','neptuneEvictedFoldsV1','queueStartupResetV1','neptuneSlotsEvictedV1'):
            self.assertEqual(observed[key],full[key])
        capped=read('capped',dict(full,evictionsTakenByDrains=2**53-1,drainCounterSaturated=True,
                                  evictionBatchesV1=dict(affected=3,peakSlots=2**53-1)))['queueSnapshotV1']
        self.assertTrue(capped['drainCounterSaturated'])
        self.assertEqual(capped['drainCounterLimit'],2**53-1)
        for label,queue in [('early',dict(full,snapshotTickMs=239)),('foreign',dict(full,writerProcessCreation100ns='123')),
                            ('impossible-folds',dict(full,neptuneEvictedFoldsV1=dict(drained=18,cleared=0,startupReset=0))),
                            ('bad-reset',dict(full,queueStartupResetV1=dict(full['queueStartupResetV1'],resets=0))),
                            ('missing-fold-slots',dict(full,neptuneSlotsEvictedV1=1)),
                            ('extra-fold',dict(full,neptunePackingV1=dict(queuedSlots=2,foldedOffers=18))),
                            ('impossible-residents',dict(full,neptunePackingV1=dict(queuedSlots=1371,foldedOffers=17))),
                            ('impossible-skips',dict(full,queueClearV1=dict(full['queueClearV1'],takenDropNoticesSkipped=4))),
                            ('bad-notice',dict(full,evictionNoticeFailuresV1=dict(failed,**{'stream-write':True}))),
                            ('notice-over',dict(full,queueClearV1=skipped,evictionNoticeFailuresV1=dict(failed,**{'no-path':2}))),
                            ('impossible-peak',dict(full,evictionBatchesV1=dict(affected=3,peakSlots=100))),
                            ('invalid-subset',dict(full,contextEvictionsClearedV1=3))]:
            invalid=read(label,queue)
            self.assertNotIn('detailGatesV1',invalid)
            self.assertNotIn('queueSnapshotV1',invalid)
        mismatch=read('op',full,operation=dict(op,ordinal='2',id='37-240-2'))
        self.assertNotIn('detailGatesV1',mismatch)
        self.assertNotIn('queueSnapshotV1',mismatch)

    def test_frame_intake_keeps_retained_file_separate_from_writer_activity(self):
        from route_log_field_returns import classify_manifest
        manifest=self.manifest()
        op=json.loads(next(s.split(b'=',1)[1] for s in manifest.splitlines() if s.startswith(b'exportOperation=')))
        name='virtual-gamepad-frames.log'
        slot=dict(file=name,failureObservations=0,counterSaturated=False,pendingRows=0,streamOpen=False,
                  streamGood=True,first=None,last=None,appendActivityV1=dict(calls=2,streamAcceptedLines=2,
                  scope='writer-instance-cumulative;before-flush;not-durability-or-retained-rows'))
        wrapper=dict(schemaVersion=1,writerPid=37,counterLimit=9007199254740991,domainSnapshotTickMs='250',
                     evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
                     snapshotAtomicAcrossSinks=False,fileWriteProof=False,sinks=[slot])
        def read(label,w,files=(),operation=op,schema=1,extra=()):
            data=dict(exportOperation=operation,bufferedNativeLogEvidence=w,schemaVersion=schema,files=[],
                      evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            p=self.make_zip('frame-'+label,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(data)),*[(n,b'not read') for n in files],*extra])
            return classify_manifest(p,marker_targets={})['virtualFrameIntakeV1']
        observed=read('active',wrapper,[name,name+'.1'])
        self.assertEqual(observed['writerState'],'reported')
        self.assertEqual(observed['acceptedAtAvailability'],2)
        self.assertEqual(observed['members'],{'active':'listed','rotated':'listed'})
        self.assertFalse(observed['deliveryProven'])
        self.assertEqual(observed['sourceOpenV1']['state'],'unreported')
        context=dict(schema=1,attempt=1,maxAttempts=2,exportOperation=op,
                     scope='ordinary-export-staging-attempt;diagnostic-only')
        source=dict(entry=name,listIndex=1,bytes=8,copyObservation=dict(copyComplete=True,
                    schema=1,scope='original-shared-copy-calls-only',stage='copied',
                    sourceSizeKnown=True,sourceBytesAtOpen=8,successfulReadBytes=8,successfulWriteBytes=8,
                    readCalls=1,writeCalls=1,destinationCreated=True,sourceStabilityProven=False,
                    durableWriteProven=False,resourceReturnProven=False,
                    virtualGamepadFramesWriterBoundary='captured-under-writer-lock'))
        opening=dict(schema=1,listIndex=1,calls=13,streamAcceptedLines=13,tickMs='10719',flushReturned=True,
                     scope=name+';writer-cumulative-after-source-open;not-durability')
        snap=dict(schemaVersion=1,evidenceScope='actual-staged-files',archiveAttemptContext=context,
                  files=[dict(entry='other',listIndex=0),source],virtualFrameOpenV1=opening)
        def receipt(value):
            return [('log-export-snapshot.json',json.dumps(value))]
        hit=read('opened',wrapper,[name],extra=receipt(snap))
        self.assertEqual(hit['acceptedAtAvailability'],2)
        self.assertEqual(hit['sourceOpenV1']['acceptedAtSourceOpen'],13)
        self.assertEqual(hit['sourceOpenV1']['elapsedMs'],10469)
        self.assertFalse(hit['deliveryProven'])
        for label,bad in [('other-op',receipt(dict(snap,archiveAttemptContext=dict(context,exportOperation={} )))),
                          ('duplicate',receipt(snap)+[('LOG-EXPORT-SNAPSHOT.JSON','{}')]),
                          ('bad-json',[('log-export-snapshot.json','{')]),
                          ('early-open',receipt(dict(snap,virtualFrameOpenV1=dict(opening,tickMs='249')))),
                          ('no-flush',receipt(dict(snap,virtualFrameOpenV1=dict(opening,flushReturned=False))))]:
            actual=read(label,wrapper,[name],extra=bad)
            self.assertEqual(actual['acceptedAtAvailability'],2)
            self.assertNotIn('acceptedAtSourceOpen',actual['sourceOpenV1'])
        for i,files in enumerate(([name+'.1'],[name,name.upper()])):
            self.assertNotIn('sourceOpenV1',read('no-active'+str(i),wrapper,files,extra=receipt(snap)))
        zero=dict(slot,appendActivityV1=dict(slot['appendActivityV1'],calls=0,streamAcceptedLines=0))
        self.assertEqual(read('zero',dict(wrapper,sinks=[zero]),[name])['acceptedAtAvailability'],0)
        self.assertEqual(read('absent',wrapper)['members']['active'],'missing')
        old=read('older',dict(wrapper,sinks=[]),[name+'.prev',name+'.previous'])
        self.assertEqual(old['members'],dict(active='missing',rotated='missing',prev='listed',previous='listed'))
        self.assertEqual(read('older-alias',wrapper,[name+'.previous',name.upper()+'.PREVIOUS'])
                         ['members']['previous'],'ambiguous')
        self.assertNotIn('acceptedAtAvailability',read('bad-schema',wrapper,[name],schema=True))
        self.assertNotIn('acceptedAtAvailability',read('mixed-case',dict(wrapper,sinks=[slot,dict(slot,file=name.upper())]),[name]))
        self.assertEqual(read('alias',wrapper,[name,name.upper()])['members']['active'],'ambiguous')
        for label,w in [('legacy',dict(wrapper,sinks=[])),('pid',dict(wrapper,writerPid=39)),
                        ('clock',dict(wrapper,domainSnapshotTickMs='230')),('duplicate',dict(wrapper,sinks=[slot,slot])),
                        ('saturated',dict(wrapper,sinks=[dict(slot,appendActivityV1=dict(slot['appendActivityV1'],calls=2**53-1))]))]:
            self.assertNotIn('acceptedAtAvailability',read(label,w,[name]))
        self.assertNotIn('acceptedAtAvailability',read('foreign',wrapper,[name],dict(op,ordinal='2',id='37-240-2')))

    def test_motion_sample_open_uses_each_active_boundary_once(self):
        from route_log_field_returns import classify_manifest
        manifest=self.manifest()
        op=json.loads(next(s.split(b'=',1)[1] for s in manifest.splitlines() if s.startswith(b'exportOperation=')))
        context=dict(schema=1,attempt=1,maxAttempts=2,exportOperation=op,
                     scope='ordinary-export-staging-attempt;diagnostic-only')
        names=['gyro-motion-samples.log','virtual-gamepad-samples.log','virtual-gamepad-frames.log','virtual-gamepad.log']
        snap=dict(archiveAttemptContext=context,files=[])
        slots=[]
        for i,(key,boundary) in enumerate(zip(('gyroSampleOpenV1','virtualSampleOpenV1','virtualFrameOpenV1','virtualEventOpenV1'),
                ('gyroMotionSamplesWriterBoundary','virtualGamepadSamplesWriterBoundary','virtualGamepadFramesWriterBoundary',
                 'virtualGamepadWriterBoundary'))):
            snap['files'].append(dict(entry=names[i],listIndex=i,copyObservation={
                'copyComplete':True,boundary:'captured-under-writer-lock'}))
            snap[key]=dict(schema=1,listIndex=i,calls=10+i,streamAcceptedLines=10+i,tickMs=str(260+i),
                           flushReturned=True,scope=names[i]+';writer-cumulative-after-source-open;not-durability')
            slots.append(dict(file=names[i],failureObservations=0,counterSaturated=False,pendingRows=0,
                streamOpen=True,streamGood=True,first=None,last=None,appendActivityV1=dict(calls=2,streamAcceptedLines=2,
                scope='writer-instance-cumulative;before-flush;not-durability-or-retained-rows')))
        def read(tag,files=names,snapshot=None,sinks=slots,claims=(),quick=False):
            if snapshot is None:
                snapshot=staged
            wrapper=dict(schemaVersion=1,writerPid=37,counterLimit=2**53-1,domainSnapshotTickMs='250',
                         evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
                         snapshotAtomicAcrossSinks=False,fileWriteProof=False,sinks=sinks)
            avail=dict(exportOperation=op,bufferedNativeLogEvidence=wrapper,schemaVersion=1,files=list(claims),
                       detailEnabled=True,gyroDetailEnabled=False,
                       evidenceScope='discovery-before-snapshot-not-packed-byte-proof')
            path=self.make_zip('sample-open-'+tag,[(EXPORT_MANIFEST_NAME,manifest),
                ('log-export-availability.json',json.dumps(avail)),('log-export-snapshot.json',json.dumps(snapshot)),
                *[(f,b'not parsed') for f in files]])
            if quick:
                from route_log_field_returns import intake_receipt
                windows=intake_receipt(path)['writerWindowsV1']
                return windows if quick=='windows' else windows['byMember']
            return classify_manifest(path,marker_targets={})
        rows=[]
        for item in snap['files']:
            copy=dict(item['copyObservation'],schema=1,scope='original-shared-copy-calls-only',stage='copied',
                      sourceSizeKnown=True,sourceBytesAtOpen=10,successfulReadBytes=10,successfulWriteBytes=10,
                      readCalls=1,writeCalls=1,destinationCreated=True,sourceStabilityProven=False,
                      durableWriteProven=False,resourceReturnProven=False)
            rows.append(dict(item,bytes=10,copyObservation=copy))
        staged=dict(snap,files=rows,schemaVersion=1,evidenceScope='actual-staged-files')
        short=read('quick',snapshot=staged,quick=True)
        for i,name in enumerate(names):
            self.assertEqual(short[name]['sourceOpenV1']['additionalStreamAcceptedLines'],8+i)
        self.assertEqual(short[names[0]]['sourceOpenV1']['deleteIntervalV1'],dict(state='unreported'))
        self.assertNotIn('deletesAtAvailability',short[names[0]])
        counts=dict(attempts=0,reopenedBelowLimit=0,reopenedAtOrAboveLimit=0)
        rotations=dict(staged,gyroSampleOpenV1=dict(staged['gyroSampleOpenV1'],rotationAtOpenV1=dict(counts,attempts=1)))
        rotated_sinks=[dict(slots[0],rotationObservationsV1=counts),*slots[1:]]
        for quick in (True,False):
            pack=read('rotate-open-'+str(quick),snapshot=rotations,sinks=rotated_sinks,quick=quick)
            lane=(pack if quick else pack['motionIntakeV1']['sampleWritersV1'])[names[0]]
            interval=lane['sourceOpenV1']['rotationIntervalV1']
            self.assertEqual((interval['additionalAttempts'],interval['unknownReopenSize']),(1,1))
        cleared=dict(count=1,acceptedAtLast=1,scope='local-deleteCurrent-or-domainClear;active-file-only')
        sinks=[dict(s,appendActivityV1=dict(s['appendActivityV1'],activeFileDeletesV1=cleared)) for s in slots]
        changes=dict(staged,gyroSampleOpenV1=dict(staged['gyroSampleOpenV1'],activeFileDeletesV1=cleared),
                     virtualSampleOpenV1=dict(staged['virtualSampleOpenV1'],calls=14,
                        activeFileDeletesV1=dict(cleared,count=2,acceptedAtLast=8)),
                     virtualFrameOpenV1=dict(staged['virtualFrameOpenV1'],activeFileDeletesV1=dict(cleared,count=0,acceptedAtLast=0)))
        view=read('quick-deletes',snapshot=changes,sinks=sinks,quick='windows')
        self.assertEqual(view['sourceOpenSequenceV1'],dict(state='compared',order=names,firstToLastMs=3))
        gyro,virtual,frame,event=(view['byMember'][name] for name in names)
        self.assertEqual(gyro['deletesAtAvailability'],1)
        self.assertEqual(gyro['sourceOpenV1']['deleteIntervalV1']['additionalActiveDeletes'],0)
        self.assertEqual(virtual['sourceOpenV1']['deleteIntervalV1'],
                         dict(state='reported',additionalActiveDeletes=1,acceptedSinceLastDeleteAtOpen=3))
        self.assertEqual(virtual['sourceOpenV1']['additionalCalls'],12)
        self.assertEqual(virtual['sourceOpenV1']['additionalStreamAcceptedLines'],9)
        self.assertEqual(frame['sourceOpenV1']['deleteIntervalV1'],dict(state='inconsistent-snapshots'))
        self.assertEqual(event['sourceOpenV1']['deleteIntervalV1'],dict(state='unreported'))
        tied=dict(staged,virtualSampleOpenV1=dict(staged['virtualSampleOpenV1'],tickMs='260'))
        self.assertEqual(read('quick-tie',snapshot=tied,quick='windows')['sourceOpenSequenceV1']['state'],'compared')
        reverse=dict(staged,gyroSampleOpenV1=dict(staged['gyroSampleOpenV1'],tickMs='262'))
        view=read('quick-reverse',snapshot=reverse,quick='windows')
        self.assertEqual(view['sourceOpenSequenceV1'],dict(state='open-order-conflict',order=names))
        for name in names[:2]:
            self.assertEqual(view['byMember'][name]['sourceOpenV1'],dict(state='open-order-conflict'))
            self.assertEqual(view['byMember'][name]['acceptedAtAvailability'],2)
        for name in names[2:]:
            self.assertEqual(view['byMember'][name]['sourceOpenV1']['state'],'reported')
        batch=read('batch-reverse',snapshot=reverse)
        self.assertEqual(batch['motionIntakeV1']['sourceOpenSequenceV1'],view['sourceOpenSequenceV1'])
        for name in names[:2]:
            self.assertEqual(batch['motionIntakeV1']['sampleWritersV1'][name]['sourceOpenV1'],
                             view['byMember'][name]['sourceOpenV1'])
        self.assertEqual(batch['virtualFrameIntakeV1']['sourceOpenV1']['state'],'reported')
        self.assertEqual(read('quick-schema',snapshot=snap,quick=True)[names[0]]['sourceOpenV1'],dict(state='copy-unqualified'))
        for tag,invalid in [('schema',snap),('size',dict(staged,files=[
                dict(rows[0],bytes=9,copyObservation=dict(rows[0]['copyObservation'],
                    sourceBytesAtOpen=9,successfulReadBytes=9,successfulWriteBytes=9)),*rows[1:]]))]:
            batch=read('batch-unqualified-'+tag,snapshot=invalid)
            self.assertEqual(batch['motionIntakeV1']['sampleWritersV1'][names[0]]['sourceOpenV1'],
                             dict(state='copy-unqualified'))
        collision=read('quick-alias',names+[names[0].upper()],snapshot=staged,quick=True)
        self.assertEqual(collision[names[0]]['member'],'ambiguous')
        self.assertNotIn('sourceOpenV1',collision[names[0]])
        rotated=read('quick-history',names[1:]+[names[0]+'.1'],snapshot=staged,quick=True)
        self.assertEqual(rotated[names[0]]['member'],'rotation-only')
        self.assertNotIn('sourceOpenV1',rotated[names[0]])
        result=read('all')
        windows=result['motionIntakeV1']['sampleWritersV1']
        for i,name in enumerate(names[:2]):
            self.assertEqual(windows[name]['sourceOpenV1']['acceptedAtSourceOpen'],10+i)
            self.assertEqual(windows[name]['sourceOpenV1']['elapsedMs'],10+i)
            self.assertFalse(windows[name]['deliveryProven'])
        self.assertEqual(result['virtualFrameIntakeV1']['sourceOpenV1']['acceptedAtSourceOpen'],12)
        event=result['motionIntakeV1']['virtualEventWriterV1']
        self.assertEqual(event['sourceOpenV1']['acceptedAtSourceOpen'],13)
        self.assertEqual(event['sourceOpenV1']['additionalStreamAcceptedLines'],11)
        for tick,expected in [('249','size-clock-conflict'),('250','reported'),('263','reported'),
                              ('264','size-clock-conflict'),(True,'invalid-size-clock')]:
            row=staged['files'][3]
            copy=dict(row['copyObservation'],writerSizeClockV1=dict(tickMs=tick,utc100ns='123'))
            doc=dict(staged,files=staged['files'][:3]+[dict(row,copyObservation=copy)])
            view=read('event-clock-'+str(tick),snapshot=doc)['motionIntakeV1']['virtualEventWriterV1']
            self.assertEqual(view['sourceOpenV1']['state'],expected)
            self.assertEqual('acceptedAtSourceOpen' in view['sourceOpenV1'],expected=='reported')
        for tag,doc,state in [('legacy',{k:v for k,v in snap.items() if k!='virtualEventOpenV1'},'unreported'),
                ('alias',dict(snap,files=snap['files']+[dict(entry=names[3].upper(),listIndex=99)]),'unbound-file'),
                ('cross',dict(snap,virtualEventOpenV1=snap['virtualSampleOpenV1']),'invalid-fields'),
                ('flush',dict(snap,virtualEventOpenV1=dict(snap['virtualEventOpenV1'],flushReturned=False)),
                 'unconfirmed-boundary')]:
            view=read('event-'+tag,snapshot=doc)['motionIntakeV1']['virtualEventWriterV1']
            self.assertEqual(view['sourceOpenV1']['state'],state)
            self.assertNotIn('acceptedAtSourceOpen',view['sourceOpenV1'])
        for tag,opts in [('alias',dict(files=names+[names[0].upper()])),
                         ('rotation',dict(files=[names[0]+'.1',*names[1:]])),
                         ('alias-slot',dict(sinks=slots+[dict(slots[0],file=names[0].upper())]))]:
            windows=read(tag,**opts)['motionIntakeV1']['sampleWritersV1']
            self.assertNotIn('sourceOpenV1',windows[names[0]])
            self.assertEqual(windows[names[1]]['sourceOpenV1']['acceptedAtSourceOpen'],11)
        claims=[dict(name=n+s,present=False,missingReason='not-created-or-not-retained')
                for n in names for s in ('','.1','.prev','.previous')]
        zero=dict(slots[0],appendActivityV1=dict(slots[0]['appendActivityV1'],calls=0,streamAcceptedLines=0))
        event_only=read('event-only',files=[],sinks=[slots[-1]])['motionIntakeV1']['virtualEventWriterV1']
        self.assertEqual(event_only['acceptedAtAvailability'],2)
        self.assertNotIn('sourceOpenV1',event_only)
        absent=read('absent',files=[],claims=claims,sinks=[zero,*slots[1:]])
        windows=absent['motionIntakeV1']['sampleWritersV1']
        self.assertEqual(windows[names[0]]['absenceV1'],dict(gateAtExport=False,
                         availability='not-created-or-not-retained',writerActivity='zero-calls-reported'))
        for lane in (windows[names[1]],absent['virtualFrameIntakeV1']):
            self.assertEqual(lane['absenceV1'],dict(gateAtExport=True,
                             availability='not-created-or-not-retained',writerActivity='calls-reported'))
            self.assertNotIn('sourceOpenV1',lane)
        conflict=read('claim',files=[names[0]+'.prev'],claims=[dict(claims[0],present=True)])
        windows=conflict['motionIntakeV1']['sampleWritersV1']
        self.assertEqual(windows[names[0]]['activeFileAbsenceV1']['availability'],'reported-present-but-absent')
        self.assertNotIn('absenceV1',windows[names[0]])
        self.assertEqual(windows[names[1]]['absenceV1']['availability'],'incomplete-or-ambiguous')
        ambiguous=read('ambiguous',files=[names[0].upper()],claims=claims)
        self.assertNotIn('absenceV1',ambiguous['motionIntakeV1']['sampleWritersV1'][names[0]])
        bad=read('bad-claims',files=[],claims=claims+[dict(claims[0],name=names[0].upper())])
        self.assertEqual(bad['motionIntakeV1']['sampleWritersV1'][names[0]]['absenceV1']['availability'],
                         'incomplete-or-ambiguous')
        swapped=dict(snap,gyroSampleOpenV1=snap['virtualSampleOpenV1'])
        windows=read('wrong',snapshot=swapped)['motionIntakeV1']['sampleWritersV1']
        self.assertEqual(windows[names[0]]['sourceOpenV1']['state'],'invalid-fields')

    def test_virtual_buffer_slots_keep_writer_and_delivery_boundaries(self):
        manifest = self.manifest()
        operation = json.loads(next(line.split('=', 1)[1] for line in manifest.decode('utf-8-sig').splitlines()
                                    if line.startswith('exportOperation=')))
        witness = dict(stage='stream-flush', tickKnown=True, tick=0, bufferedRowsAtObservation=3,
                       errorCodeObserved=False, errorCode=None)
        sample = dict(file='virtual-gamepad-samples.log', failureObservations=1, counterSaturated=False,
                      pendingRows=0, streamOpen=True, streamGood=True, first=witness, last=witness)
        event = dict(sample, file='virtual-gamepad.log', failureObservations=0, pendingRows=2, first=None, last=None)
        wrapper = dict(schemaVersion=1, writerPid=37, counterLimit=9007199254740991,
                       evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
                       snapshotAtomicAcrossSinks=False, fileWriteProof=False, sinks=[event, sample])
        document = dict(schemaVersion=1, evidenceScope='discovery-before-snapshot-not-packed-byte-proof',
                        exportOperation=operation, files=[])
        on = self.make_zip('buffer-pair-on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS, tick='260'))])
        window = parse_device_local_window('2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000')
        rotation = dict(witness, stage='rotation-size-still-at-limit', tick=400, bufferedRowsAtObservation=0)
        counts = dict(attempts=4, reopenedBelowLimit=2, reopenedAtOrAboveLimit=1)
        calls = dict(replaced=2,belowLimit=0,replaceErrors=1,sizeErrors=0,
                     lastError=dict(stage='replace',attemptTickMs=400,code=32))
        rotated = dict(sample, failureObservations=2, last=rotation, rotationObservationsV1=counts,rotationCallsV1=calls)
        rotation_wrapper = dict(wrapper, sinks=[event, rotated])
        for label, slot_wrapper, op in (
                ('matched', wrapper, operation), ('other-pid', dict(rotation_wrapper, writerPid=38), operation),
                ('rotation-endpoint', rotation_wrapper, operation),
                ('bad-counts', dict(wrapper, sinks=[event, dict(sample, rotationObservationsV1=dict(counts, attempts=1))]), operation),
                ('duplicate-slot', dict(wrapper, sinks=[event, sample, rotated]), operation),
                ('other-operation', rotation_wrapper, dict(operation, id='37-240-2', ordinal='2'))):
            with self.subTest(label=label):
                receipt = json.dumps(dict(document, bufferedNativeLogEvidence=slot_wrapper, exportOperation=op)).encode()
                field = self.make_zip(label, [(EXPORT_MANIFEST_NAME, manifest), ('log-export-availability.json', receipt)])
                result = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True)
                self.assertEqual(result['state'], 'candidate-win5-single-export')
                view = result['retainedLaneEvidenceV1']['exportMemberInventorySourcesV1']['virtualBufferSlotsV1']
                self.assertEqual(view['receiptSha256'], hashlib.sha256(receipt).hexdigest())
                pair = check_pair(self.package, self.receipt, field, on, include_retained_lanes=True,
                                  off_virtual_local_window=window, on_virtual_local_window=window)
                per_arm = pair['virtualPairPeriodicObservationsV1']['off']
                warnings = [dict(member='virtual-gamepad.log', kind='reported-pending-buffer-rows'),
                            dict(member='virtual-gamepad-samples.log', kind='reported-buffer-failure-observations')]
                self.assertEqual(per_arm['bufferReview']['warnings'], warnings if label in ('matched', 'rotation-endpoint', 'bad-counts') else
                                 warnings[:1] if label == 'duplicate-slot' else [])
                self.assertEqual(per_arm['bufferReview']['rotationLimitWitnessesV1'],
                    [dict(member='virtual-gamepad-samples.log', sourceRowIndex=1, reportedEndpoints={'last': rotation})]
                    if label == 'rotation-endpoint' else [])
                expected_counts = ([dict(member='virtual-gamepad-samples.log', sourceRowIndex=1, state='reported',
                                         counterSaturated=False, unknownOutcomeAttempts=1, **counts)]
                                   if label == 'rotation-endpoint' else
                                   [dict(member='virtual-gamepad-samples.log', sourceRowIndex=1, state='invalid-fields')]
                                   if label == 'bad-counts' else [])
                self.assertEqual(per_arm['bufferReview']['rotationObservationsV1'], expected_counts)
                if label=='rotation-endpoint':
                    projected, = per_arm['bufferReview']['rotationCallsV1']
                    self.assertEqual(projected['reported'],calls)
                    self.assertEqual(projected['unclassifiedAttempts'],1)
                    self.assertEqual(projected['lastErrorDomain'],'win32')
                else:
                    self.assertNotIn('rotationCallsV1',per_arm['bufferReview'])
                self.assertEqual(per_arm['bufferReview']['receiptSha256'], view['receiptSha256'])
                summary = pair['virtualPairOptimizationReviewV1']['blockers']
                self.assertEqual([item for item in summary if item.startswith('off:') and '-buffer-' in item],
                                 [f"off:{warning['member']}:{warning['kind']}" for warning in per_arm['bufferReview']['warnings']])
                self.assertEqual(per_arm['observationState'], 'inconclusive-retained-evidence'
                                 if label == 'other-operation' else 'no-bound-rows-observed')
                if label == 'other-operation':
                    self.assertEqual(per_arm['inventoryWarnings'], ['discovery-receipt-operation-unqualified-or-differs'])
                    self.assertEqual(view['receiptState'], 'operation-unqualified-or-differs')
                    self.assertEqual(view['slots'], [])
                elif label == 'other-pid':
                    self.assertFalse(view['exportPidMatch'])
                    self.assertEqual(view['slots'], [])
                else:
                    self.assertTrue(view['exportPidMatch'])
                    regular, periodic = view['slots']
                    self.assertEqual(regular['reported']['pendingRows'], 2)
                    if label in ('matched', 'rotation-endpoint', 'bad-counts'):
                        self.assertEqual(periodic['state'], 'reported-failures-observed')
                        self.assertEqual(periodic['last']['reported']['tick'], 400 if label == 'rotation-endpoint' else 0)
                        self.assertEqual(periodic['reported']['pendingRows'], 0)
                    else:
                        self.assertEqual(periodic['selectionStatus'], 'ambiguous-slot')
                        self.assertEqual(periodic['reported'], {})

    def test_win5_single_separates_label_timeline_and_old_build_from_diagnostic_evidence(self):
        fault = ('fan-host-fault.log', b'{"eventName":"host.exit-forced"}\n')
        fixtures = [
            ('wrong-label', self.manifest(), True, 'opposes-label', 'matching-export-time-disk-exe'),
            ('wrong-timeline', self.manifest(detail=ON_FIELDS + timeline('2026-12-06T10:04:00.000 off settings-load pid=37')),
             False, 'matches-label', 'matching-export-time-disk-exe'),
            ('old-build', self.manifest(detail=ON_FIELDS).replace(self.native.upper().encode(), b'A' * 64),
             True, 'matches-label', 'native-digest-mismatch'),
        ]
        for name, manifest, compatible, label_state, export_state in fixtures:
            with self.subTest(name=name):
                field = self.make_zip(name, [(EXPORT_MANIFEST_NAME, manifest), fault])
                report = check_win5_single(self.package, self.receipt, field, 'on', include_retained_lanes=True)
                self.assertEqual(report['state'], 'not-admitted')
                self.assertEqual(report['timelineCompatibleWithAdmission'], compatible)
                self.assertEqual(report['fieldExport']['exportVirtualDetailLabelCheck'], label_state)
                self.assertEqual(report['fieldExport']['state'], export_state)
                self.assertEqual(report['retainedLaneQualification'], 'diagnostic-only-not-admitted')
                self.assertNotIn('retainedPairDeltaV1', report)

    def test_win5_single_reports_periodic_witness_and_gap_even_on_wrong_build(self):
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        window = parse_device_local_window(start, end)
        member = 'virtual-gamepad-samples.log'
        row = dict(event='input-idle-window', writerEnvelopeSchema=1, writerPid=37,
                   writerProcessCreation100ns='134409080606891189', time=start)
        raw = (json.dumps(row) + '\n').encode()
        snapshot = dict(schemaVersion=1, evidenceScope='actual-staged-files', files=[dict(
            entry=member + '.1', status='rotated-log-disappeared-before-snapshot', originalBytesRetained=False)])
        selected = self.manifest(detail=ON_FIELDS)
        for label, manifest, qualification in (
                ('correct', selected, 'candidate-only'),
                ('old', selected.replace(self.native.upper().encode(), b'A' * 64), 'diagnostic-only-not-admitted')):
            with self.subTest(label=label):
                field = self.make_zip(label, [(EXPORT_MANIFEST_NAME, manifest), (member, raw),
                    ('log-export-snapshot.json', json.dumps(snapshot))])
                report = check_win5_single(self.package, self.receipt, field, 'on', include_retained_lanes=True,
                                           virtual_local_window=window)
                self.assertEqual(report['retainedLaneQualification'], qualification)
                view = report['virtualPeriodicObservationsV1']
                self.assertNotIn('off', view)
                self.assertNotIn('retainedPairDeltaV1', report)
                on = view['on']
                self.assertEqual(on['observationState'], 'bound-rows-observed')
                self.assertEqual(on['retainedCoverageState'], 'retained-evidence-gap-indicated')
                self.assertEqual(on['zipSha256'], report['fieldExport']['zipSha256'])
                measured = next(m for m in on['members'] if m['member'] == member)
                witness, = measured['periodicGroups']
                self.assertEqual(witness['example']['rawLineSha256'], hashlib.sha256(raw).hexdigest())
                self.assertEqual(witness['example']['line'], 1)

    def test_win5_single_does_not_project_uninspectable_zip(self):
        field = self.make_zip('no-manifest', [('fan-host-fault.log', b'{}\n')])
        report = check_win5_single(self.package, self.receipt, field, 'on', include_retained_lanes=True)
        self.assertEqual(report['state'], 'not-admitted')
        self.assertEqual(report['fieldExport']['state'], 'manifest-missing')
        self.assertNotIn('retainedLaneEvidenceV1', report)

    def test_win5_single_cost_capture_points_use_explicit_bounds_not_emission(self):
        window = parse_cost_capture_window('2026-12-06T01:50:00.250+08:00', '2026-12-05T17:51:00Z')
        lower, upper = window
        for start, end in (('2026-12-06T01:50:00', '2026-12-05T17:51:00Z'),
                           ('2026-12-06T01:50:00+07:60', '2026-12-05T17:51:00Z'),
                           ('2026-12-06T01:51:00+08:00', '2026-12-05T17:51:00Z')):
            with self.assertRaises(ValueError):
                parse_cost_capture_window(start, end)

        deferred = dict(version=4, logBudgetPolicy='VC-MSI-COST-LOG-BUDGET-20261024-R1',
                        recordMaxBytes=16384, runId='fixture', emittedAtUtc='2026-12-05T17:52:10Z')
        base = dict(writerPid=55, writerBirthFileTime='123', windowMs=1000, frames=30,
                    hostInstanceId='fixture', epoch=2, powerGeneration=3, runId='fixture',
                    msiCostWindowDeferred=deferred)
        rows = [dict(base, t=value) for value in (lower - 1, lower, upper - 1, upper, True)]
        rows += [dict(base, t=lower, writerBirthFileTime='invalid'),
                 dict(base, t=lower, msiCostWindowDeferred=dict(deferred, version=2)),
                 dict(base, t=lower, kind='cost-window-summary')]
        data = b''.join((json.dumps(row) + '\n').encode() for row in rows)
        data += json.dumps(dict(base, t=lower)).encode()  # no LF, not a retained complete line
        name = 'input-host-cost.log'
        field = self.make_zip('capture-window', [(EXPORT_MANIFEST_NAME, self.manifest(detail=ON_FIELDS)), (name, data)])
        result = check_win5_single(self.package, self.receipt, field, 'on', include_retained_lanes=True,
                                   cost_capture_window=window)
        cost = next(m for m in result['retainedLaneEvidenceV1']['members'] if m['member'] == name)
        view = cost['inputHostCostCaptureWindowV1']
        self.assertEqual((view['startUtcEpochMs'], view['endUtcEpochMsExclusive']), window)
        self.assertEqual({state: entry['rows'] for state, entry in view['groups'].items()}, {
            'before-window': 1, 'in-window': 2, 'at-or-after-window': 1, 'capture-point-unqualified': 3})
        for entry in view['groups'].values():
            e = entry['example']
            self.assertEqual(verify_line(field, e['archiveSha256'], name, e['archiveEntryOccurrence'], e['line'],
                                         e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                             'verified-line-bytes')

    def test_win5_fan_wake_receipts_preserve_four_volumes_with_high_frequency_off(self):
        member = 'fan-lifecycle.log'
        row = dict(event='lifecycle.resume-curve-restored', caller='fanHost-lifecycle',
                   reason='current-control-write-receipt', ok=True, pid=37,
                   writerProcessCreation100ns='134409080606891189', generation=2, intentRevision=7)
        encoded = lambda value: json.dumps(value).encode() + b'\n'
        field = self.make_zip('fan-wake-ordinary', [(EXPORT_MANIFEST_NAME, self.manifest()),
            (member, b'\xef\xbb\xbf' + encoded(dict(row, detail='transported'))),
            (member + '.1', encoded(dict(row, detail='compat-route-callback-returned-no-scope'))),
            (member + '.prev', encoded(dict(row, detail='not-observed')) + encoded(row).rstrip(b'\n')),
            (member + '.previous', encoded(dict(row, ok=False, detail='transported')))])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True)
        self.assertEqual(report['state'], 'candidate-win5-single-export')
        volumes = [m for m in report['retainedLaneEvidenceV1']['members'] if m['member'].startswith(member)]
        self.assertEqual(len(volumes), 4)
        for volume, label in zip(volumes, ('transported', 'compat-route-callback-returned-no-scope',
                                           'not-observed', 'invalid-receipt')):
            view = volume['fanWakeCurveReceiptEvidence']
            self.assertEqual(sum(view['counts'].values()), 1)
            self.assertEqual(view['counts'][label], 1)
            example, = view['examples']
            self.assertEqual(example['line'], 1)
            self.assertEqual(example.get('generation'), 2 if label != 'invalid-receipt' else None)
            self.assertEqual(volume['coverageWarnings'], ['unterminated-tail'] if label == 'not-observed' else [])

    def test_win5_fan_native_wake_ready_is_not_curve_receipt_or_renderer_delivery(self):
        member = 'fan-lifecycle.log'
        physical, public = 'fan-physical-wake-ready', 'fan-public-wake-ready'
        row = dict(event=physical, pid=37, writerProcessCreation100ns='134409080606891189',
                   generation=4, sharedGeneration=2, sharedPowerCommitted=False, scope='fan-only')
        encode = lambda row: json.dumps(row).encode() + b'\r\n'
        raw = b'\xef\xbb\xbf' + encode(row)
        old = encode(dict(row, event=public, writerProcessCreation100ns='22'))
        uncertain = encode(dict(row, event=public, pid=True, generation=True, sharedPowerCommitted=0))
        field = self.make_zip('native-fan-ready', [(EXPORT_MANIFEST_NAME, self.manifest()),
            (member, raw + encode(row) * 32 + encode(row).rstrip()),
            (member + '.1', old + uncertain), ('nested/' + member, raw)])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True)
        members = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        active, rotated = [members[name]['fanNativeWakeReadyVolumeV1'] for name in (member, member + '.1')]
        self.assertEqual(active['counts'], [dict(event=physical, reportedWriter='export-writer', rows=33)])
        self.assertEqual(active['omittedExamples'], 25)
        actual = active['examples'][0]
        self.assertEqual(actual['reported']['generation'], 4)
        self.assertEqual(actual['reported']['sharedGeneration'], 2)
        self.assertIs(actual['reported']['sharedPowerCommitted'], False)
        self.assertEqual(actual['location']['byteLength'], len(raw))
        self.assertEqual(actual['location']['rawLineSha256'], hashlib.sha256(raw).hexdigest())
        self.assertEqual(rotated['counts'], [dict(event=public, reportedWriter=bucket, rows=1)
                                             for bucket in ('same-pid-other-birth', 'writer-unresolved')])
        for key in ('generation', 'sharedPowerCommitted', 'pid', 'writerProcessCreation100ns'):
            self.assertNotIn(key, rotated['examples'][1]['reported'])
        self.assertEqual(sum(members[member]['fanWakeCurveReceiptEvidence']['counts'].values()), 0)
        self.assertEqual(members[member]['coverageWarnings'], ['unterminated-tail'])

    def test_win5_fan_receipt_window_preserves_volumes_and_rejects_conflicting_clock(self):
        start, end = '2026-12-05T17:50:00.0000000+00:00', '2026-12-05T17:51:00Z'
        earlier = '2026-12-05T17:49:59.9999999+00:00'
        instance = 'a' * 32

        def row(stamp, **fields):
            value = dict(timestampUtc=stamp, atUtc=stamp, processId=55, hostInstanceId=instance,
                         runId=f'fan-host:55:{instance}', eventName='hc-operation.timeout') | fields
            return (json.dumps(value) + '\n').encode()

        ledger, runtime = 'fan-host-fault.log', 'yeman-fan-host-runtime.3.log'
        raw = row(earlier) + row(start) + row(end) + row(start, atUtc=end) + row(start, runId='other')
        field = self.make_zip('fan-receipt-window', [(EXPORT_MANIFEST_NAME, self.manifest()),
            (ledger, raw + row(start).rstrip()), (runtime, row(start) + row(start, eventName='other-receipt'))])
        output = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                   fan_receipt_window=parse_cost_capture_window('2026-12-06T01:50:00+08:00', end))
        views = {m['member']: m['fanHostReceiptWindowV1'] for m in output['retainedLaneEvidenceV1']['members']
                 if 'fanHostReceiptWindowV1' in m}
        self.assertEqual((views[ledger]['memberRole'], views[runtime]['memberRole']), ('fault-ledger', 'runtime'))
        self.assertEqual({g['timeState']: g['rows'] for g in views[ledger]['groups']}, {
            'at-or-after-window': 1, 'before-window': 1, 'in-window': 1, 'receipt-time-unqualified': 2})
        self.assertEqual({g['event']: g['rows'] for g in views[runtime]['groups']}, {
            'hc-operation.timeout': 1, 'other-event': 1})
        for name, view in views.items():
            for group in view['groups']:
                e = group['example']
                self.assertEqual(verify_line(field, e['archiveSha256'], name, e['archiveEntryOccurrence'], e['line'],
                                             e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                                 'verified-line-bytes')

    def test_fan_heartbeat_window_separates_periodic_returns_and_errors(self):
        start, end = '2026-12-05T17:50:00Z', '2026-12-05T17:51:00Z'
        instance = 'a' * 32
        def row(event, stamp, *, alternate=None, **details):
            value = dict(timestampUtc=stamp, atUtc=alternate or stamp, processId=55, hostInstanceId=instance,
                         runId=f'fan-host:55:{instance}', eventName=event,
                         details=dict(operation='heartbeat-session-verify', **details))
            return (json.dumps(value) + '\n').encode()

        routine = row('hc-operation.return', start, timedOut=False, error=None)
        error = row('hc-operation.return', start, timedOut=False, error='fixture')
        outside = row('hc-operation.begin', end)
        conflicting = row('hc-operation.return', start, alternate=end, timedOut=True)
        runtime, ledger = 'yeman-fan-host-runtime.log', 'fan-host-fault.log'
        field = self.make_zip('fan-heartbeat-window', [(EXPORT_MANIFEST_NAME, self.manifest()),
            (runtime, routine + outside + conflicting), (ledger, error)])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                   fan_receipt_window=parse_cost_capture_window(start, end))
        members = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        for member, expected in ((runtime, {('in-window', 'no-timeout-no-error-reported'): len(routine),
                                            ('at-or-after-window', 'begin'): len(outside),
                                            ('receipt-time-unqualified', 'reported-timeout'): len(conflicting)}),
                                 (ledger, {('in-window', 'reported-error'): len(error)})):
            groups = members[member]['fanHostReceiptWindowV1']['heartbeatGroups']
            self.assertEqual({(g['timeState'], g['outcome']): g['bytes'] for g in groups}, expected)
            for g in groups:
                self.assertEqual(g['rows'], 1)
                e = g['example']
                self.assertEqual(verify_line(field, e['archiveSha256'], member, e['archiveEntryOccurrence'], e['line'],
                                             e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                                 'verified-line-bytes')

    def test_window_does_not_merge_reused_fan_pid_and_uses_same_instance_startup_only(self):
        ledger, runtime = 'fan-host-fault.log', 'yeman-fan-host-runtime.log'
        stamp = '2026-12-05T17:50:30Z'

        def row(n, event, at=stamp, **details):
            instance = n * 32
            return (json.dumps(dict(processId=55, hostInstanceId=instance, runId='fan-host:55:' + instance,
                                   eventName=event, timestampUtc=at, atUtc=at, details=details)) + '\n').encode()

        marker = {'loadedHostMvidGuidBytesHexV1': 'a' * 32}
        timeout = 'hc-operation.timeout'
        field = self.make_zip('fan-instance-window', [(EXPORT_MANIFEST_NAME, self.manifest()),
            (ledger, row('1', timeout) + row('2', timeout) + row('3', timeout)),
            (runtime, row('1', 'host.instance-started', at='2026-12-05T17:49:30Z', **marker))])
        window = parse_cost_capture_window('2026-12-05T17:50:00Z', '2026-12-05T17:51:00Z')
        with patch('measure_log_zip_delta.FAN_INSTANCE_LIMIT', 2):
            result = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                       fan_receipt_window=window)
        retained = result['retainedLaneEvidenceV1']
        view = next(m['fanHostReceiptWindowV1'] for m in retained['members'] if m['member'] == ledger)
        first, second = view['inWindowByInstance']
        self.assertEqual(view['groups'][0]['rows'], 3)
        self.assertEqual(view['inWindowRowsBeyondInstanceLimit'], 1)
        self.assertEqual([g['hostInstanceId'] for g in (first, second)], ['1' * 32, '2' * 32])
        self.assertEqual(first['reportedMvidGuidBytesHex'], 'a' * 32)
        self.assertIsNone(second['reportedMvidGuidBytesHex'])
        self.assertEqual(second['identityState'], 'startup-identity-not-retained-in-selected-volumes')
        e = second['events'][0]['example']
        self.assertEqual(e['line'], 2)
        self.assertEqual(verify_line(field, e['archiveSha256'], ledger, e['archiveEntryOccurrence'], e['line'],
                                     e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                         'verified-line-bytes')

    def test_startup_mvid_reference_is_qualified_and_advisory_per_archive(self):
        payload = b'fan fixture DLL'
        with zipfile.ZipFile(self.package, 'a') as archive:
            archive.writestr('PowerControl/fan-host-v2/YeManFanHost.dll', payload)
        receipt = dict(self.receipt, zipSha256=hashlib.sha256(self.package.read_bytes()).hexdigest(),
                       fanHostSha256=hashlib.sha256(payload).hexdigest(), expectedFanHostMvidGuidBytesHexV1='A' * 32)

        def row(instance, mvid):
            pid = 55
            return (json.dumps(dict(processId=pid, hostInstanceId=instance, runId=f'fan-host:{pid}:{instance}',
                                   eventName='host.instance-started', timestampUtc='2026-12-05T17:50:30Z',
                                   atUtc='2026-12-05T17:50:30Z', details={'loadedHostMvidGuidBytesHexV1': mvid}))
                    + '\n').encode()

        instance = '1' * 32
        ledger = 'fan-host-fault.log'
        off = self.make_zip('startup-off', [(EXPORT_MANIFEST_NAME, self.manifest()), (ledger, row(instance, 'a' * 32))])
        detail_identity = json.loads(row('3' * 32, 'a' * 32))
        detail_identity.update(eventName='host.identity', details=dict(assemblyMvid='a' * 32,
            evidenceScope='assemblyMvid=load-time; assemblyFileSha256/payload*=startup-disk'))
        markerless = json.loads(row('3' * 32, 'a' * 32)); markerless['details'] = {}
        on = self.make_zip('startup-on', [(EXPORT_MANIFEST_NAME, self.manifest(birth='93', detail=ON_FIELDS)),
                                          (ledger, row(instance, 'b' * 32) + row('2' * 32, 'a' * 32) +
                                           row('2' * 32, 'b' * 32) + (json.dumps(markerless)+'\n').encode()),
                                          ('yeman-fan-host-runtime.log', (json.dumps(detail_identity)+'\n').encode() +
                                           row('4' * 32, 'a' * 32))])
        report = check_pair(self.package, receipt, off, on, include_retained_lanes=True)
        self.assertEqual(report['state'], 'candidate-pair')
        startup_pair = report['fanStartupPairEvidenceV1']
        self.assertEqual(startup_pair['state'], 'fan-startup-review-required')
        self.assertIn('fan-operator-action-windows-not-reviewed', startup_pair['blockers'])
        self.assertIn('off:no-qualified-host-instance-observed-in-window', startup_pair['blockers'])
        views = report['retainedLaneEvidenceV1']
        lookup = 'fanHostInstanceIdentityV1'
        self.assertEqual(views['off'][lookup]['packageReceiptReferenceV1']['expectedMvidGuidBytesHex'], 'a' * 32)
        self.assertEqual([g['packageReceiptMvidCheck'] for g in views['off'][lookup]['groups']],
                         ['matches-receipt-reference'])
        self.assertEqual([g['packageReceiptMvidCheck'] for g in views['on'][lookup]['groups']],
                         ['differs-from-receipt-reference', 'startup-identity-not-comparable',
                          'matches-receipt-reference', 'matches-receipt-reference'])
        always_on, = [g['lowFrequencyStartupMvidV1'] for g in views['off'][lookup]['groups']]
        self.assertEqual(always_on['state'], 'matches-receipt-reference')
        self.assertEqual(always_on['examples'][0]['example']['member'], ledger)
        self.assertEqual([g['lowFrequencyStartupMvidV1']['state'] for g in views['on'][lookup]['groups']],
                         ['differs-from-receipt-reference', 'conflicting-low-frequency-startup-mvids',
                          'not-observed-in-selected-fault-ledger', 'not-observed-in-selected-fault-ledger'])
        window = parse_cost_capture_window('2026-12-05T17:50:00Z', '2026-12-05T17:51:00Z')
        key = 'expectedFanHostMvidGuidBytesHexV1'
        for ref, expected in ((receipt, 'matches-receipt-reference'), (dict(receipt, **{key: '0' * 32}),
                               'unqualified-receipt-reference'), ({k: v for k, v in receipt.items() if k != 'fanHostSha256'},
                               'unqualified-receipt-reference'), ({k: v for k, v in receipt.items() if k != key}, None)):
            with self.subTest(expected=expected):
                single = check_win5_single(self.package, ref, off, 'off', include_retained_lanes=True,
                                           fan_receipt_window=window)
                self.assertEqual(single['state'], 'candidate-win5-single-export')
                member = next(m for m in single['retainedLaneEvidenceV1']['members'] if m['member'] == ledger)
                group = member['fanHostReceiptWindowV1']['inWindowByInstance'][0]
                self.assertEqual(group.get('packageReceiptMvidCheck'), expected)
                self.assertEqual(group.get('lowFrequencyStartupMvidCheckV1'), expected)

    def test_fan_pair_checklist_distinguishes_low_witness_from_other_identity_and_gates(self):
        import copy
        from check_log_field_inputs import fan_startup_pair_evidence
        instance = dict(processId=55, hostInstanceId='1'*32)
        group = dict(instance, packageReceiptMvidCheck='matches-receipt-reference',
                     lowFrequencyStartupMvidV1={'state':'matches-receipt-reference'})
        lane = dict(fanHostInstanceIdentityV1=dict(packageReceiptReferenceV1={'state':'receipt-reference'},groups=[group]),
                    members=[dict(member='fan-host-fault.log', fanHostReceiptWindowV1=dict(inWindowByInstance=[instance]))])
        report = dict(state='candidate-pair', runningBuildGateV1=dict(offSameWriterMarkerMatches=True,onSameWriterMarkerMatches=True),
            fanExportReadingsV1={arm:{'state':arm} for arm in ('off','on')},
            fanHostFlagExportReadingsV1={'off':{'state':'missing'},'on':{'state':'enabled-token'}},
            fanPayloadDiskComparisonV1={arm:{'YeManFanHost.dll':{'state':'matches'}} for arm in ('off','on')},
            retainedLaneEvidenceV1={'off':copy.deepcopy(lane),'on':copy.deepcopy(lane)},
            retainedPairActionWindowsV1={'comparison':{'warnings':[]}, 'off':{}, 'on':{}})
        ready = fan_startup_pair_evidence(report)
        self.assertEqual(ready['state'], 'retained-fan-startup-checklist-clear')
        self.assertFalse(ready['optimizationJustified'] or ready['continuousGateProven'])
        report['retainedLaneEvidenceV1']['off']['fanHostInstanceIdentityV1']['groups'][0][
            'lowFrequencyStartupMvidV1']['state'] = 'not-observed-in-selected-fault-ledger'
        report['fanHostFlagExportReadingsV1']['on']['state'] = 'unsupported-file'
        report['fanPayloadDiskComparisonV1']['off']['YeManFanHost.dll']['state'] = 'mismatch'
        report['retainedPairActionWindowsV1']['on']['deviceLocalExportClockV1'] = dict(
            state='no-late-start-warning', endState='window-end-beyond-export-stamp-second')
        review = fan_startup_pair_evidence(report)
        self.assertEqual(review['state'], 'fan-startup-review-required')
        self.assertEqual(set(review['blockers']), {'off:YeManFanHost.dll:disk-payload-mismatch',
            'off:observed-host-fault-ledger-startup-not-matched','on:fan-host-flag-export-reading-not-matched',
            'on:fan-action-window-conflicts-with-export-stamp'})
        self.assertEqual(review['arms']['off']['retainedInstancesObservedInWindow'][0]['retainedStartupState'],
                         'matches-receipt-reference')

    def test_low_startup_conflict_not_hidden_by_another_identity_event(self):
        payload = b'fan fixture DLL'
        with zipfile.ZipFile(self.package, 'a') as archive:
            archive.writestr('PowerControl/fan-host-v2/YeManFanHost.dll', payload)
        receipt = dict(self.receipt, zipSha256=hashlib.sha256(self.package.read_bytes()).hexdigest(),
                       fanHostSha256=hashlib.sha256(payload).hexdigest(), expectedFanHostMvidGuidBytesHexV1='a' * 32)
        common = dict(processId=55, hostInstanceId='1' * 32, runId='fan-host:55:'+'1'*32,
                      atUtc='2026-12-05T17:50:30Z', timestampUtc='2026-12-05T17:50:30Z')
        startup = lambda mvid: dict(common, eventName='host.instance-started',
                                    details={'loadedHostMvidGuidBytesHexV1':mvid})
        detail_shape = dict(common, eventName='host.identity', details=dict(assemblyMvid='b'*32,
                            evidenceScope='assemblyMvid=load-time; assemblyFileSha256/payload*=startup-disk'))
        raw = [(json.dumps(row)+'\n').encode() for row in (startup('a'*32),detail_shape,startup('c'*32),startup('d'*32))]
        ledger = 'fan-host-fault.log'
        field = self.make_zip('startup-conflict-with-competing-event', [(EXPORT_MANIFEST_NAME,self.manifest()),
                              (ledger,b''.join(raw))])
        window = parse_cost_capture_window('2026-12-05T17:50:00Z', '2026-12-05T17:51:00Z')
        result = check_win5_single(self.package, receipt, field, 'off', include_retained_lanes=True,
                                   fan_receipt_window=window)
        lanes = result['retainedLaneEvidenceV1']
        instance, = lanes['fanHostInstanceIdentityV1']['groups']
        self.assertEqual(instance['identityState'], 'conflicting-startup-mvids')
        low = instance['lowFrequencyStartupMvidV1']
        self.assertEqual(low['state'], 'conflicting-low-frequency-startup-mvids')
        self.assertEqual([row['example']['line'] for row in low['examples']], [1,3])
        self.assertEqual(low['examples'][1]['example']['rawLineSha256'],hashlib.sha256(raw[2]).hexdigest())
        member = next(m for m in lanes['members'] if m['member'] == ledger)
        selected, = member['fanHostReceiptWindowV1']['inWindowByInstance']
        self.assertEqual(selected['lowFrequencyStartupMvidCheckV1'], 'conflicting-low-frequency-startup-mvids')

    def test_dedicated_frame_window_preserves_legacy_and_rejects_wrong_rows(self):
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        frame=dict(event='input-host-frame-evidence',writerEnvelopeSchema=1,writerPid=37,
                   writerProcessCreation100ns='134409080606891189',time=start,formatVersion=2,
                   snapshotReason='periodic',diagnosticOnly=True,diagnosticRecoveryReoffer=False,frameScopeSchema=1)
        edge=dict(frame,snapshotReason='state-change')
        del edge['frameScopeSchema']
        def encode(*rows):
            return b''.join((json.dumps(r)+'\n').encode() for r in rows)
        name='virtual-gamepad-frames.log'
        field=self.make_zip('virtual-frames',[(EXPORT_MANIFEST_NAME,self.manifest(detail=ON_FIELDS)),
            (name,encode(frame,edge,dict(frame,ok=False),dict(frame,event='input-idle-window'))),
            (name+'.1',encode(dict(frame,writerProcessCreation100ns='93'))),
            ('virtual-gamepad.log',encode(frame,edge))])
        output=check_win5_single(self.package,self.receipt,field,'on',include_retained_lanes=True,
                                 virtual_local_window=parse_device_local_window(start,end))
        members={r['member']:r for r in output['virtualPeriodicObservationsV1']['on']['members']}
        self.assertEqual(members[name]['observedInWindowRows'],1)
        self.assertEqual(members[name]['observedInWindowEvents'],['input-host-frame-evidence'])
        self.assertEqual(members[name+'.1']['observedInWindowRows'],0)
        self.assertEqual(members['virtual-gamepad.log']['observedInWindowRows'],1)
        self.assertIn('failure-or-transition-in-periodic-lane',members[name]['laneWarnings'])
        self.assertIn('unclassified-event-in-periodic-lane',members[name]['laneWarnings'])
        self.assertFalse(members['virtual-gamepad.log']['laneWarnings'])
        self.assertNotIn('on:retained-periodic-rows-in-event-lane',output['virtualPeriodicObservationsV1']['warnings'])
        v=next(r for r in output['retainedLaneEvidenceV1']['members'] if r['member']==name)
        self.assertEqual(sum(x['rows'] for x in v['virtualSampleWrongLaneV1']),3)

    def test_virtual_local_window_keeps_failures_and_stale_writers_out_of_sample_count(self):
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        birth = '134409080606891189'
        member = 'virtual-gamepad-samples.log.1'
        base = dict(event='input-idle-window', writerEnvelopeSchema=1, writerPid=37,
                    writerProcessCreation100ns=birth)
        rows = [dict(base, time=stamp) for stamp in ('2026-12-06T01:49:59.999', start, end, start + 'Z',
                                                    '2026-02-30T01:50:00.000')]
        rows += [dict(base, time=start, writerProcessCreation100ns='93'), dict(base, time=start, writerEnvelopeSchema=2),
                 dict(base, time=start, ok=False), dict(base, time=start, event='unknown-transition'),
                 dict(base, time=start, event='input-signal-activity')]
        complete = b''.join((json.dumps(row) + '\n').encode() for row in rows) + b'{broken\n'
        raw = complete + json.dumps(rows[1]).encode()
        field = self.make_zip('virtual-local-sample', [(EXPORT_MANIFEST_NAME, self.manifest(detail=ON_FIELDS)),
                                                        (member, raw)])
        window = parse_device_local_window(start, end)
        for invalid in ((start + 'Z', end), (end, start), ('2026-02-30T01:50:00.000', end)):
            with self.assertRaises(ValueError):
                parse_device_local_window(*invalid)
        output = check_win5_single(self.package, self.receipt, field, 'on', include_retained_lanes=True,
                                   virtual_local_window=window)
        view = next(m for m in output['retainedLaneEvidenceV1']['members'] if m['member'] == member)
        groups = view['virtualPeriodicLocalWindowV1']['groups']
        self.assertEqual({(g['timeState'], g['reportedWriter']): g['rows'] for g in groups}, {
            ('before-window', 'export-writer'): 1, ('in-window', 'export-writer'): 1,
            ('at-or-after-window', 'export-writer'): 1, ('local-time-unqualified', 'export-writer'): 2,
            ('writer-not-bound-to-export', 'same-pid-other-birth'): 1,
            ('writer-not-bound-to-export', 'writer-unresolved'): 1})
        lanes = view['virtualLaneLocalWindowV1']['groups']
        self.assertEqual({g['kind']: g['rows'] for g in lanes if g['timeState'] == 'in-window'},
                         {'periodic-sample': 1, 'explicit-failure': 1, 'unclassified': 1,
                          'event-or-transition-evidence': 1})
        malformed, = [g for g in lanes if g['kind'] == 'unclassified' and g['reportedWriter'] == 'writer-unresolved']
        self.assertEqual((malformed['timeState'], malformed['rows'], malformed['bytes']),
                         ('writer-not-bound-to-export', 1, len(b'{broken\n')))
        self.assertEqual(sum(g['rows'] for g in view['virtualSampleWrongLaneV1']), 3)
        selected = next(m for m in output['virtualPeriodicObservationsV1']['on']['members'] if m['member'] == member)
        self.assertIn('unclassified-event-in-periodic-lane', selected['laneWarnings'])
        wrong, = selected['unclassifiedWrongLaneGroups']
        self.assertEqual((wrong['event'], wrong['rows'], wrong['example']['line']), ('unknown-transition', 1, 9))
        self.assertEqual({g['kind'] for g in selected['failureAndTransitionGroups']},
                         {'explicit-failure', 'event-or-transition-evidence'})
        breakdown = selected['inWindowEvidenceEventsV1']
        self.assertEqual(breakdown, view['virtualLaneLocalWindowV1']['inWindowEvidenceEventsV1'])
        self.assertEqual(breakdown['omitted'], {'rows': 0, 'bytes': 0})
        self.assertEqual([(g['kind'], g['event'], g['example']['line']) for g in breakdown['groups']], [
            ('event-or-transition-evidence', 'input-signal-activity', 10),
            ('explicit-failure', 'input-idle-window', 8)])
        self.assertEqual(sum(g['rows'] for g in lanes), view['completeLines'])
        self.assertEqual(sum(g['bytes'] for g in lanes), len(complete))
        self.assertEqual(view['unterminatedTailBytes'], len(raw) - len(complete))
        for group in groups + lanes + [wrong] + breakdown['groups']:
            e = group['example']
            self.assertEqual(verify_line(field, e['archiveSha256'], member, e['archiveEntryOccurrence'], e['line'],
                                         e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'],
                             'verified-line-bytes')

    def test_virtual_evidence_event_breakdown_caps_names_without_changing_failure_volume(self):
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        window = parse_device_local_window(start, end)
        member = 'virtual-gamepad.log'
        base = dict(ok=False, writerEnvelopeSchema=1, writerPid=37,
                    writerProcessCreation100ns='134409080606891189', time=start)

        def encode(**fields):
            return (json.dumps(dict(base, **fields)) + '\n').encode()

        raw = [encode(event='unexpected event name'),
               *(encode(event=f'failure-{n}') for n in range(64)),
               encode(event='failure-0'), encode(event='excluded', time=end),
               encode(event='other-writer', writerProcessCreation100ns='93')]
        field = self.make_zip('virtual-evidence-limit', [(EXPORT_MANIFEST_NAME, self.manifest()),
                                                         (member, b''.join(raw))])
        output = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                   virtual_local_window=window)
        selected = next(m for m in output['virtualPeriodicObservationsV1']['off']['members'] if m['member'] == member)
        totals, = selected['failureAndTransitionGroups']
        breakdown = selected['inWindowEvidenceEventsV1']
        self.assertEqual(len(breakdown['groups']), breakdown['groupLimit'])
        self.assertEqual(breakdown['omitted'], dict(rows=1, bytes=len(raw[64])))
        placement = output['virtualPeriodicObservationsV1']['off']['lowFrequencyWindowReviewV1']['placementV1']
        self.assertEqual(placement['memberGroupLimitOmissions'], [dict(member=member, **breakdown['omitted'])])
        self.assertEqual(breakdown['groups'][0]['event'], None)
        same = next(g for g in breakdown['groups'] if g['event'] == 'failure-0')
        self.assertEqual((same['rows'], same['example']['line']), (2, 2))
        for quantity in ('rows', 'bytes'):
            self.assertEqual(sum(g[quantity] for g in breakdown['groups']) + breakdown['omitted'][quantity],
                             totals[quantity])

    def test_virtual_window_time_bounds_follow_retained_rows_not_file_order(self):
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        early, late = '2026-12-06T01:50:23.000', '2026-12-06T01:50:51.000'
        base = dict(event='input-idle-window', writerEnvelopeSchema=1, writerPid=37,
                    writerProcessCreation100ns='134409080606891189')
        rows = [dict(base, time=late), dict(base, time=early),
                dict(base, time=start, writerProcessCreation100ns='93'),
                dict(base, time=start, ok=False), dict(base, time=end),
                dict(base, time=early), dict(base, time=late)]
        def member_bytes(entries):
            return b''.join((json.dumps(row) + '\n').encode() for row in entries)

        member = 'virtual-gamepad-samples.log'
        field = self.make_zip('virtual-local-extent', [(EXPORT_MANIFEST_NAME, self.manifest(detail=ON_FIELDS)),
            (member, member_bytes(rows)), (member + '.1', member_bytes([dict(base, time=start)])),
            (member + '.prev', member_bytes([dict(base, time=early)])),
            ('virtual-gamepad.log.previous', member_bytes([dict(base, time=late)]))])
        output = check_win5_single(self.package, self.receipt, field, 'on', include_retained_lanes=True,
                                   virtual_local_window=parse_device_local_window(start, end))
        volumes = {row['member']: row for row in output['retainedLaneEvidenceV1']['members']}
        for key in ('virtualLaneLocalWindowV1', 'virtualPeriodicLocalWindowV1'):
            groups = [g for g in volumes[member][key]['groups'] if g.get('kind', 'periodic-sample') == 'periodic-sample']
            inside, = [g for g in groups if g['timeState'] == 'in-window']
            outside, = [g for g in groups if g['timeState'] == 'at-or-after-window']
            stale, = [g for g in groups if g['timeState'] == 'writer-not-bound-to-export']
            rotated, = volumes[member + '.1'][key]['groups']
            legacy_sample, = volumes[member + '.prev'][key]['groups']
            legacy_event, = volumes['virtual-gamepad.log.previous'][key]['groups']
            self.assertEqual((inside['earliestTimeLocal'], inside['latestTimeLocal']), (early, late))
            self.assertEqual((outside['earliestTimeLocal'], outside['latestTimeLocal']), (end, end))
            self.assertNotIn('earliestTimeLocal', stale)
            self.assertNotIn('latestTimeLocal', stale)
            self.assertEqual((rotated['earliestTimeLocal'], rotated['latestTimeLocal']), (start, start))
            self.assertEqual((legacy_sample['rows'], legacy_sample['earliestTimeLocal']), (1, early))
            self.assertEqual((legacy_event['rows'], legacy_event['earliestTimeLocal']), (1, late))
        legacy_periodic, = volumes['virtual-gamepad.log.previous']['retainedPeriodicInEventLaneV1']
        self.assertEqual(legacy_periodic['rows'], 1)
        selected = next(m for m in output['virtualPeriodicObservationsV1']['on']['members'] if m['member'] == member)
        self.assertIn('periodic-wall-stamp-backward-in-file-order', selected['laneWarnings'])
        group, = selected['periodicGroups']
        ordered = group['retainedStampOrderV1']
        self.assertEqual([ordered[k] for k in ('adjacentPairs', 'forwardPairs', 'sameStampPairs', 'backwardPairs')],
                         [3, 1, 1, 1])
        for name, delta, prev, curr in (('firstBackwardStep', -28000, 1, 2), ('largestForwardStep', 28000, 6, 7)):
            step = ordered[name]
            self.assertEqual((step['wallDeltaMs'], step['previous']['line'], step['current']['line']), (delta, prev, curr))
            for role in ('previous', 'current'):
                e = step[role]
                self.assertEqual(verify_line(field, e['archiveSha256'], member, 0, e['line'], e['byteOffset'],
                                             e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')
        rotated = next(m for m in output['virtualPeriodicObservationsV1']['on']['members']
                       if m['member'] == member + '.1')
        self.assertEqual(rotated['periodicGroups'][0]['retainedStampOrderV1']['adjacentPairs'], 0)

    def test_virtual_gate_window_detects_switch_and_return_without_changing_admission(self):
        lower, upper = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        before, middle = '2026-12-06T01:49:59.999', '2026-12-06T01:50:30.000'
        window = parse_device_local_window(lower, upper)

        def edge(stamp, value):
            return f'{stamp} {value} settings-save pid=37'

        cases = (
            ((), 'timeline-unqualified'),
            ((edge(lower, 'off'),), 'no-observation-before-window'),
            ((edge(before, 'off'), edge(upper, 'on'), edge('2026-12-06T01:51:01.000', 'off')),
             'consistent-retained-timeline'),
            ((edge(before, 'off'), edge(lower, 'on'), edge(middle, 'off')),
             'opposite-state-reported-in-window'),
            ((edge(before, 'on'), edge(lower, 'off')), 'opposite-state-reported-before-window'),
            ((edge(before, 'off'), edge(middle, 'on'), edge(middle, 'off')), 'local-time-order-unqualified'),
            ((edge(before, 'off'), edge(middle, 'on'), edge(lower, 'off')), 'local-time-order-unqualified'),
            (tuple(edge(f'2026-12-06T01:49:00.{i:03}', 'off' if i % 2 else 'on') for i in range(64)),
             'history-at-limit'),
        )
        for i, (edges, expected) in enumerate(cases):
            with self.subTest(expected=expected, i=i):
                field = self.make_zip(f'gate-window-{i}', [(EXPORT_MANIFEST_NAME, self.manifest(
                    detail=OFF_FIELDS + (timeline(*edges) if edges else b'')))])
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           virtual_local_window=window)
                self.assertEqual(report['state'], 'candidate-win5-single-export')
                view = report['virtualGateLocalWindowV1']
                self.assertEqual(view['state'], expected)
                self.assertEqual(view['manifestSha256'], report['fieldExport']['manifestSha256'])
                if expected == 'opposite-state-reported-in-window':
                    self.assertEqual([r['value'] for r in view['observationsInWindow']], ['on', 'off'])
                    self.assertEqual(view['lastObservationBeforeWindow']['timeLocal'], before)
                elif expected == 'consistent-retained-timeline':
                    self.assertEqual(view['observationsInWindow'], [])

    def test_gate_observations_after_export_stamp_stay_visible_without_admission_change(self):
        stamp = b'exportedAtLocal=2026-12-06T01:50:01\n'
        before = '2026-12-06T01:49:59.000 off settings-load pid=37'
        on = '2026-12-06T01:50:01.999 on settings-save pid=37'
        for last_time, state in (('2026-12-06T01:50:01.999', 'consistent-retained-timeline'),
                                 ('2026-12-06T01:50:02.000', 'timeline-crosses-export-stamp')):
            with self.subTest(last_time=last_time):
                # Keep switch timestamps ordered even at the boundary of the reported second.
                last = f'{last_time} off settings-save pid=37'
                field = self.make_zip(last_time.replace(':', '_'), [(EXPORT_MANIFEST_NAME,
                    self.manifest(detail=OFF_FIELDS + timeline(before, on.replace('.999', '.998'), last)) + stamp)])
                window = parse_device_local_window('2026-12-06T01:50:00.000', '2026-12-06T01:50:01.000')
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           virtual_local_window=window)
                self.assertEqual(report['state'], 'candidate-win5-single-export')
                view = report['virtualGateLocalWindowV1']
                self.assertEqual(view['state'], state)
                self.assertEqual([row['timeLocal'] for row in view['observationsAfterExportStampSecond']],
                                 [last_time] if state == 'timeline-crosses-export-stamp' else [])

    def test_pair_virtual_window_checks_leave_admission_unchanged(self):
        before = '2026-12-06T01:49:59.000'
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'

        def edge(stamp, value):
            return f'{stamp} {value} settings-save pid=37'

        on = self.make_zip('gate-pair-on', [(EXPORT_MANIFEST_NAME, self.manifest(
            '2', detail=ON_FIELDS + timeline(edge(before, 'on')), tick='300'))])
        window = parse_device_local_window(start, end)
        overlap_warning = 'overlapping-local-windows-same-reported-writer'
        cases = (
            ('overlap', timeline(edge(before, 'off')), window, 'review-required', [overlap_warning], 60000, 60000),
            ('touching', timeline(edge('2026-12-06T01:48:59.000', 'off')),
             parse_device_local_window('2026-12-06T01:49:00.000', start),
             'no-duration-or-timeline-warning', [], 60000, 0),
            ('mismatch', timeline(edge(before, 'off'), edge(start, 'on'),
                                  edge('2026-12-06T01:50:10.000', 'off')),
             parse_device_local_window(start, '2026-12-06T01:50:30.001'), 'review-required',
             ['different-wall-clock-durations', overlap_warning, 'off:opposite-state-reported-in-window'], 30001, 30001),
        )
        for name, edges, off_window, expected, warnings, duration, overlap in cases:
            with self.subTest(name=name):
                off = self.make_zip('gate-pair-' + name, [(EXPORT_MANIFEST_NAME, self.manifest(
                    detail=OFF_FIELDS + edges))])
                report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True,
                                    off_virtual_local_window=off_window, on_virtual_local_window=window)
                self.assertEqual(report['state'], 'candidate-pair')
                checks = report['virtualPairWindowChecksV1']
                self.assertEqual((checks['state'], checks['warnings'], checks['durationMs']),
                                 (expected, warnings, {'off': duration, 'on': 60000}))
                self.assertEqual(checks['sameReportedWriterOverlapMs'], overlap)

                review = report['virtualPairOptimizationReviewV1']
                self.assertEqual(review['state'], 'resolve-evidence-gaps')
                self.assertIn('on:no-bound-periodic-rows-in-periodic-lane', review['blockers'])
                self.assertTrue(set(warnings) <= set(review['blockers']))

        reused = self.make_zip('gate-pair-reused-pid', [(EXPORT_MANIFEST_NAME, self.manifest(
            '2', birth='93', detail=ON_FIELDS + timeline(edge(before, 'on')), tick='300'))])
        off = self.make_zip('gate-pair-overlap-off', [(EXPORT_MANIFEST_NAME, self.manifest(
            detail=OFF_FIELDS + timeline(edge(before, 'off'))))])
        report = check_pair(self.package, self.receipt, off, reused, include_retained_lanes=True,
                            off_virtual_local_window=window, on_virtual_local_window=window)
        self.assertEqual(report['state'], 'candidate-pair')
        checks = report['virtualPairWindowChecksV1']
        self.assertIsNone(checks['sameReportedWriterOverlapMs'])
        self.assertNotIn(overlap_warning, checks['warnings'])

    def test_virtual_optimization_review_requires_field_check_even_without_blockers(self):
        start = '2026-12-06T01:50:00.000'
        off_start = '2026-12-06T01:49:00.000'
        off_window = parse_device_local_window(off_start, start)
        on_window = parse_device_local_window(start, '2026-12-06T01:51:00.000')

        def observation(event, stamp):
            return json.dumps(dict(event=event, time=stamp, writerEnvelopeSchema=1, writerPid=37,
                                   writerProcessCreation100ns='134409080606891189')) + '\n'

        off_manifest = self.manifest(detail=OFF_FIELDS + timeline('2026-12-06T01:48:59.000 off settings-save pid=37'))
        off = self.make_zip('optimization-off', [(EXPORT_MANIFEST_NAME, off_manifest),
            ('virtual-gamepad.log', observation('input-signal-activity', off_start))])
        on_members = [(EXPORT_MANIFEST_NAME, self.manifest('2', tick='300',
            detail=ON_FIELDS + timeline('2026-12-06T01:49:59.000 on settings-save pid=37'))),
            ('virtual-gamepad-samples.log', observation('input-idle-window', start))]
        on = self.make_zip('optimization-on', on_members + [
            ('virtual-gamepad.log', observation('input-signal-activity', start))])
        kwargs = dict(include_retained_lanes=True, off_virtual_local_window=off_window, on_virtual_local_window=on_window)
        accepted = check_pair(self.package, self.receipt, off, on, **kwargs)
        review = accepted['virtualPairOptimizationReviewV1']
        self.assertEqual(accepted['state'], 'candidate-pair')
        self.assertIn('retainedPairDeltaV1', accepted)
        identity_gap = 'running-build-verification-not-requested'
        self.assertEqual((review['state'], review['blockers']), ('resolve-evidence-gaps', [identity_gap]))
        self.assertIn('independent-low-frequency-action-results', review['manualReview'])
        comparison = review['lowFrequencyEventLaneComparisonV1']
        self.assertEqual(comparison['state'], 'shared-labels-observed')
        self.assertEqual(comparison['sharedEventLabels'], ['input-signal-activity'])
        disjoint = self.make_zip('optimization-on-disjoint-low', on_members + [
            ('virtual-gamepad.log', observation('hidhide.unplugged-unhide', start))])
        pair = check_pair(self.package, self.receipt, off, disjoint, **kwargs)
        self.assertEqual(pair['state'], 'candidate-pair')
        assessment = pair['virtualPairOptimizationReviewV1']
        self.assertEqual(assessment['state'], 'resolve-evidence-gaps')
        self.assertEqual(assessment['blockers'], [identity_gap, 'no-shared-named-low-frequency-event-lane-evidence'])
        comparison = assessment['lowFrequencyEventLaneComparisonV1']
        self.assertEqual(comparison['state'], 'disjoint-observed-labels')
        self.assertEqual(comparison['sharedEventLabels'], [])
        self.assertEqual(comparison['offOnlyEventLabels'], ['input-signal-activity'])
        self.assertEqual(comparison['onOnlyEventLabels'], ['hidhide.unplugged-unhide'])
        wrong_lane = self.make_zip('optimization-on-low-only-in-periodic', [on_members[0],
            ('virtual-gamepad-samples.log', on_members[1][1] + observation('input-signal-activity', start))])
        pair = check_pair(self.package, self.receipt, off, wrong_lane, **kwargs)
        assessment = pair['virtualPairOptimizationReviewV1']
        self.assertIn('named-low-frequency-event-lane-evidence-incomplete', assessment['blockers'])
        comparison = assessment['lowFrequencyEventLaneComparisonV1']
        self.assertEqual(comparison['state'], 'named-event-lane-evidence-not-available-on-both-sides')
        self.assertEqual(comparison['sharedEventLabels'], [])
        on_without_low = self.make_zip('optimization-on-without-low', on_members)
        off_without_low = self.make_zip('optimization-off-without-low', [(EXPORT_MANIFEST_NAME, off_manifest),
            ('virtual-gamepad.log', observation('input-signal-activity', start))])
        for off_arm, on_arm, missing in ((off, on_without_low, 'on'), (off_without_low, on, 'off')):
            with self.subTest(missing=missing):
                pair = check_pair(self.package, self.receipt, off_arm, on_arm, **kwargs)
                self.assertEqual(pair['state'], 'candidate-pair')
                assessment = pair['virtualPairOptimizationReviewV1']
                self.assertEqual(assessment['state'], 'resolve-evidence-gaps')
                self.assertEqual(assessment['blockers'], [identity_gap, f'{missing}:no-bound-low-frequency-rows'])
        rejected = check_pair(self.package, self.receipt, on, off, **kwargs)
        self.assertEqual(rejected['state'], 'not-admitted')
        self.assertIn('package-or-export-pair-not-admitted', rejected['virtualPairOptimizationReviewV1']['blockers'])

    def test_cli_checks_action_and_virtual_window_alignment_without_discarding_reads(self):
        off_start, off_end = '2026-12-06T01:49:00.000', '2026-12-06T01:50:00.000'
        on_start, on_end = off_end, '2026-12-06T01:51:00.000'
        off = self.make_zip('alignment-off', [(EXPORT_MANIFEST_NAME, self.manifest(
            detail=OFF_FIELDS + timeline('2026-12-06T01:48:59.000 off settings-save pid=37')))])
        on = self.make_zip('alignment-on', [(EXPORT_MANIFEST_NAME, self.manifest('2', tick='300',
            detail=ON_FIELDS + timeline('2026-12-06T01:49:59.000 on settings-save pid=37')))])
        receipt = self.directory / 'alignment-receipt.json'
        receipt.write_text(json.dumps(self.receipt), encoding='utf-8')
        command = [*FIELD_CLI,
                   '--package', str(self.package), '--receipt', str(receipt), '--high-off', str(off),
                   '--high-on', str(on), '--retained-lane-evidence', '--off-virtual-local-window', off_start, off_end,
                   '--on-virtual-local-window', on_start, on_end, '--off-action-window', off_start+'+08:00', off_end+'+08:00']
        mismatch = 'on:action-and-virtual-wall-bounds-differ'
        drift = 'on:action-offset-changed-within-window'
        for bounds, flags, warnings in (
            ((on_start+'+08:00', on_end+'+08:00'), (True, True), []),
            (('2026-12-06T02:50:00.000+09:00', '2026-12-06T02:51:00.000+09:00'), (False, True), [mismatch]),
            ((on_start+'+08:00', on_end+'+07:00'), (True, False), [drift]),
            ((on_start+'+08:01', on_end+'+08:01'), (True, True), []),
        ):
            with self.subTest(bounds=bounds):
                run = self.run_cli(command + ['--on-action-window', *bounds], capture_output=True, text=True)
                self.assertEqual(run.returncode, 0, run.stderr)
                report = json.loads(run.stdout)
                self.assertEqual(report['state'], 'candidate-pair')
                self.assertIn('retainedPairActionWindowsV1', report)
                self.assertIn('virtualPairPeriodicObservationsV1', report)
                checks = report['virtualPairWindowChecksV1']
                self.assertEqual(checks['warnings'], warnings)
                self.assertEqual(checks['actionWindowAlignmentV1']['on'], dict(actionBoundsWithOffsets=list(bounds),
                    sameWallBounds=flags[0], sameOffsetWithinArm=flags[1]))
                optimization = report['virtualPairOptimizationReviewV1']
                self.assertTrue(set(warnings) <= set(optimization['blockers']))
                if bounds[0].endswith('+08:01'):
                    self.assertEqual(report['retainedPairActionWindowsV1']['comparison']['overlapMs'], 60000)
                    self.assertIn('overlapping-operator-utc-windows', optimization['blockers'])

    def test_export_local_stamp_warns_only_after_reported_second(self):
        stamp = b'exportedAtLocal=2026-12-06T01:50:00\n'
        on = self.make_zip('stamp-on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS) + stamp)])
        off = self.make_zip('stamp-off', [(EXPORT_MANIFEST_NAME, self.manifest() + stamp)])
        same = parse_device_local_window('2026-12-06T01:50:00.999', '2026-12-06T01:51:00.999')
        late = parse_device_local_window('2026-12-06T01:50:01.000', '2026-12-06T01:51:01.000')
        report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True,
                            off_virtual_local_window=same, on_virtual_local_window=late)
        self.assertEqual(report['state'], 'candidate-pair')
        view = report['virtualPairWindowChecksV1']
        self.assertIn('on:window-start-after-export-stamp', view['warnings'])
        self.assertIn('off:window-end-beyond-export-stamp-second', view['warnings'])
        self.assertEqual(view['exportLocalWindowChecksV1']['off']['state'], 'no-late-start-warning')
        self.assertEqual(view['exportLocalWindowChecksV1']['off']['endState'], 'window-end-beyond-export-stamp-second')
        for end, expected in (('2026-12-06T01:50:01.000', 'no-late-end-warning'),
                              ('2026-12-06T01:50:01.001', 'window-end-beyond-export-stamp-second')):
            with self.subTest(end=end):
                window = parse_device_local_window('2026-12-06T01:49:59.999', end)
                single = check_win5_single(self.package, self.receipt, off, 'off', include_retained_lanes=True,
                                           topology_local_window=window, rtss_local_window=window,
                                           virtual_local_window=window)
                self.assertEqual(single['state'], 'candidate-win5-single-export')
                checks = single['exportLocalWindowChecksV1']
                self.assertEqual({name: (item['endState'], item['endLocalExclusive']) for name, item in checks.items()},
                                 {name: (expected, end) for name in ('topology', 'rtss', 'virtual')})
        for suffix, state in ((stamp, 'window-start-after-export-stamp'), (b'', 'export-time-not-reported'),
                              (stamp * 2, 'export-time-ambiguous'),
                              (stamp.replace(b'12-06', b'02-30'), 'export-time-invalid')):
            with self.subTest(state=state):
                field = self.make_zip(state, [(EXPORT_MANIFEST_NAME, self.manifest() + suffix)])
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           topology_local_window=late, rtss_local_window=late)
                self.assertEqual(report['state'], 'candidate-win5-single-export')
                self.assertEqual({name: item['state'] for name, item in report['exportLocalWindowChecksV1'].items()},
                                 {'topology': state, 'rtss': state})
                if suffix != stamp:
                    self.assertEqual({item['endState'] for item in report['exportLocalWindowChecksV1'].values()}, {state})

    def test_specialty_receipt_selection_rejects_conflicting_export_clock(self):
        lower, upper = '2026-12-06T01:50:00.900', '2026-12-06T01:50:01.000'
        late = '2026-12-06T01:50:01.001'
        manifest_stamp = b'exportedAtLocal=2026-12-06T01:50:00\r\n'
        identity = dict(schemaVersion=1, pid=37, writerProcessCreation100ns='134409080606891189')
        topology = dict(identity, event='display-topology-request-result', stage='invalid-request',
                        topologyReadbackVerified=False, osSubmitted=False, osResult=None, requestedTopology=None)
        rtss = dict(identity, event='rtss-stop-request-result', ok=False, reason='power-changed',
                    attempted=0, stopped=0, pending=0, error=1223, returnedTargets=0, omittedTargets=0, targets=[])
        cases = (
            ('exclusive-boundary', manifest_stamp, lower, upper, ()),
            ('crosses', manifest_stamp, lower, late, ('window-end-beyond-export-stamp-second',)),
            ('starts-late', manifest_stamp, upper, late,
             ('window-start-after-export-stamp', 'window-end-beyond-export-stamp-second')),
            ('old-no-stamp', b'', upper, late, ()),
        )
        for name, stamp, start, end, reasons in cases:
            with self.subTest(name=name):
                raw = b''.join((json.dumps(dict(row, time=start)) + '\n').encode() for row in (topology, rtss))
                field = self.make_zip(name, [(EXPORT_MANIFEST_NAME, self.manifest() + stamp),
                                             ('native-lifecycle.log', raw)])
                window = parse_device_local_window(start, end)
                report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                           topology_local_window=window, rtss_local_window=window,
                                           topology_expected_mode='clone',
                                           rtss_observed_target=('37', '134409080606891189'))
                self.assertEqual(report['state'], 'candidate-win5-single-export')
                for key in ('displayTopologyLocalWindowV1', 'rtssStopLocalWindowV1'):
                    result = report[key]
                    self.assertEqual(result['qualifiedRetainedRows'], 1)
                    self.assertEqual(result['state'], 'inconclusive-retained-evidence' if reasons else
                                     'one-retained-candidate')
                    self.assertEqual(result['selectedRetainedReceipt'] is None, bool(reasons))
                    self.assertEqual(result['selectionBlockersV1'],
                                     [dict(kind='action-window-conflicts-with-export-stamp', reasons=list(reasons))]
                                     if reasons else [])
                if reasons:
                    self.assertEqual(report['displayTopologyLocalWindowV1']['operatorModeComparisonV1']['state'],
                                     'not-comparable')
                    self.assertEqual(report['rtssStopLocalWindowV1']['operatorTargetComparisonV1']['state'],
                                     'not-comparable')

    def test_pair_periodic_observations_exclude_failures_and_other_writers(self):
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        window = parse_device_local_window(start, end)
        member = 'virtual-gamepad-samples.log.previous'
        row = dict(event='input-idle-window', writerEnvelopeSchema=1, writerPid=37,
                   writerProcessCreation100ns='134409080606891189', time=start)
        def encode(*rows):
            return b''.join((json.dumps(item) + '\n').encode() for item in rows)

        off = self.make_zip('off-failure-and-stale', [(EXPORT_MANIFEST_NAME, self.manifest()),
            (member, encode(dict(row, ok=False), dict(row, ok=False, time=end),
                            dict(row, writerProcessCreation100ns='93'))),
            ('virtual-gamepad.log', encode(dict(row, event='input-signal-activity')))])
        on = self.make_zip('on-legacy-rotation', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS)),
            (member, encode(row))])
        report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True,
                            off_virtual_local_window=window, on_virtual_local_window=window)
        self.assertEqual(report['state'], 'candidate-pair')
        view = report['virtualPairPeriodicObservationsV1']
        self.assertEqual(view['warnings'], [])
        self.assertEqual(view['off']['observationState'], 'no-bound-rows-observed')
        self.assertEqual(view['on']['observationState'], 'bound-rows-observed')
        for label, expected in (('off', []), ('on', ['input-idle-window'])):
            self.assertEqual(view[label]['retainedCoverageState'], 'selected-volumes-readable-history-unproven')
            selected, = [m for m in view[label]['members'] if m['member'] == member]
            self.assertEqual(selected['observedInWindowEvents'], expected)
            self.assertEqual(selected['observedInWindowRows'], len(expected))
            self.assertEqual(selected['observedInWindowRawBytes'], len(encode(row)) if expected else 0)
            self.assertEqual(selected['coverageWarnings'], [])
            self.assertEqual(selected['lane'], 'periodic')
            if label == 'off':
                group, = selected['failureAndTransitionGroups']
                self.assertEqual((group['kind'], group['rows'], group['bytes'], group['example']['line']),
                                 ('explicit-failure', 1, len(encode(dict(row, ok=False))), 1))
                self.assertEqual(selected['laneWarnings'], ['failure-or-transition-in-periodic-lane'])
            else:
                self.assertEqual(selected['failureAndTransitionGroups'], [])
                self.assertEqual(selected['laneWarnings'], [])
        event = next(m for m in view['off']['members'] if m['member'] == 'virtual-gamepad.log')
        transition, = event['failureAndTransitionGroups']
        self.assertEqual(transition['kind'], 'event-or-transition-evidence')
        self.assertEqual(event['laneWarnings'], [])
        review = view['off']['lowFrequencyWindowReviewV1']['placementV1']
        self.assertEqual({(entry['event'], entry['placement']) for entry in review['events']}, {
            ('input-idle-window', 'observed-only-in-periodic-lane'),
            ('input-signal-activity', 'observed-only-in-event-lane')})
        failure, = [entry for entry in review['events'] if entry['kind'] == 'explicit-failure']
        self.assertEqual(failure['members'][0]['example']['member'], member)
        self.assertEqual(view['on']['lowFrequencyWindowReviewV1']['placementV1']['events'], [])
        failure = dict(row, ok=False)
        misrouted = self.make_zip('on-event-lane-periodic', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS)),
            (member, encode(row, failure)), ('virtual-gamepad.log.prev', encode(row, failure))])
        report = check_pair(self.package, self.receipt, off, misrouted, include_retained_lanes=True,
                            off_virtual_local_window=window, on_virtual_local_window=window)
        self.assertEqual(report['state'], 'candidate-pair')
        view = report['virtualPairPeriodicObservationsV1']
        self.assertEqual(view['warnings'], ['on:retained-periodic-rows-in-event-lane'])
        self.assertEqual({m['lane'] for m in view['on']['members'] if m['observedInWindowEvents']}, {'event', 'periodic'})
        placed, = view['on']['lowFrequencyWindowReviewV1']['placementV1']['events']
        self.assertEqual((placed['event'], placed['placement']), ('input-idle-window', 'observed-in-both-lanes'))
        self.assertEqual({(entry['member'], entry['rows'], entry['example']['line']) for entry in placed['members']},
                         {(member, 1, 2), ('virtual-gamepad.log.prev', 1, 2)})
        self.assertNotIn('rows', placed)

    def test_window_keeps_uncertain_low_frequency_rows_separate(self):
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        window = parse_device_local_window(start, end)
        member = 'virtual-gamepad-samples.log.1'
        event_member = 'virtual-gamepad.log'
        row = dict(event='input-idle-window', writerEnvelopeSchema=1, writerPid=37,
                   writerProcessCreation100ns='134409080606891189', time=start, ok=False)
        def encode(*rows):
            return b''.join((json.dumps(item) + '\n').encode() for item in rows)

        field = self.make_zip('uncertain-low', [(EXPORT_MANIFEST_NAME, self.manifest()),
            (event_member, encode(row, dict(row, time='invalid'), dict(row, writerEnvelopeSchema=0, time=end),
                                  dict(row, writerProcessCreation100ns='93'))),
            (member, encode(dict(row, event='unclassified-low', ok=True, writerEnvelopeSchema=0),
                            dict(row, event='input-signal-activity', ok=True, writerEnvelopeSchema=0)))])
        report = check_win5_single(self.package, self.receipt, field, 'off', include_retained_lanes=True,
                                   virtual_local_window=window)
        arm = report['virtualPeriodicObservationsV1']['off']
        low = arm['lowFrequencyWindowReviewV1']
        self.assertEqual(low['state'], 'review-required')
        self.assertTrue(low['boundFailureOrTransitionObserved'])
        self.assertTrue(low['uncertainOriginalRowsReported'])
        self.assertEqual(arm['observationState'], 'no-bound-rows-observed')
        expected = {event_member: [('explicit-failure', 'local-time-unqualified', 2)],
                    member: [('event-or-transition-evidence', 'unresolved-writer-possible-window', 2),
                             ('unclassified-event-in-periodic-lane', 'unresolved-writer-possible-window', 1)]}
        for selected in arm['members']:
            groups = selected['uncertainLowFrequencyGroupsV1']
            self.assertEqual([(g['kind'], g['timeState'], g['example']['line']) for g in groups],
                             expected.get(selected['member'], []))
            for group in groups:
                self.assertEqual(group['rows'], 1)
                e = group['example']
                self.assertEqual(verify_line(field, e['archiveSha256'], e['member'], 0, e['line'],
                    e['byteOffset'], e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')

    def test_pair_periodic_missing_observation_exposes_retained_gaps(self):
        start = '2026-12-06T01:50:00.000'
        window = parse_device_local_window(start, '2026-12-06T01:51:00.000')
        row = dict(event='input-idle-window', writerEnvelopeSchema=1, writerPid=37,
                   writerProcessCreation100ns='134409080606891189', time=start)
        raw = b''.join((json.dumps(item) + '\n').encode() for item in (
            dict(row, time='invalid'), dict(row, writerEnvelopeSchema=0))) + b'{'
        member = 'virtual-gamepad-samples.log'
        rotated = member + '.1'
        snapshot = dict(schemaVersion=1, evidenceScope='actual-staged-files', files=[dict(
            entry=rotated, originalBytesRetained=False, status='rotated-log-disappeared-before-snapshot')])
        off = self.make_zip('periodic-gaps-off', [(EXPORT_MANIFEST_NAME, self.manifest()),
                                                 ('log-export-snapshot.json', json.dumps(snapshot))])
        on = self.make_zip('periodic-gaps-on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS)),
                                             (member, raw)])
        report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True,
                            off_virtual_local_window=window, on_virtual_local_window=window)
        self.assertEqual(report['state'], 'candidate-pair')
        view = report['virtualPairPeriodicObservationsV1']
        self.assertEqual(view['off']['observationState'], 'inconclusive-retained-evidence')
        self.assertEqual(view['off']['retainedCoverageState'], 'retained-evidence-gap-indicated')
        self.assertEqual(view['off']['stagedReceipt']['operationBinding'], 'not-reported')
        missing, = [m for m in view['off']['members'] if m['member'] == rotated]
        self.assertEqual(missing['exportMemberPresenceV1']['snapshot'], 'reported-rotation-disappeared')
        self.assertEqual(missing['coverageWarnings'], ['snapshot-reported-rotation-disappeared'])
        self.assertIsNone(missing['periodicFootprintV1'])
        self.assertEqual(view['on']['observationState'], 'inconclusive-retained-evidence')
        self.assertEqual(view['warnings'], ['on:no-bound-retained-periodic-rows-in-window'])
        selected, = [m for m in view['on']['members'] if m['member'] == member]
        self.assertEqual(selected['observedInWindowRows'], 0)
        footprint = selected['periodicFootprintV1']
        self.assertEqual(footprint['wholeMemberRawBytes'], len(raw))
        self.assertEqual(footprint['unplacedPeriodicRows'], 2)
        self.assertEqual(footprint['unplacedPeriodicRawBytes'], len(raw) - 1)
        self.assertEqual(footprint['boundPeriodicEventsByRawBytes'], [])
        self.assertCountEqual(selected['coverageWarnings'], ['unterminated-tail',
                              'periodic-local-time-unqualified', 'periodic-writer-unresolved'])

    def test_off_periodic_unknown_writer_only_blocks_when_stamp_could_hit_window(self):
        start, end = '2026-12-06T01:49:00.000', '2026-12-06T01:50:00.000'
        off_window = parse_device_local_window(start, end)
        on_window = parse_device_local_window(end, '2026-12-06T01:51:00.000')
        member = 'virtual-gamepad-samples.log.1'
        def row(event, stamp, schema=1):
            return (json.dumps(dict(event=event, time=stamp, writerEnvelopeSchema=schema, writerPid=37,
                                    writerProcessCreation100ns='134409080606891189')) + '\n').encode()

        older = row('input-idle-window', '2026-12-06T01:48:59.999', 0)
        upper = row('input-idle-window', end, 0)
        on = self.make_zip('possible-window-on', [(EXPORT_MANIFEST_NAME, self.manifest('2', tick='300',
            detail=ON_FIELDS + timeline('2026-12-06T01:49:59.000 on settings-save pid=37'))),
            ('virtual-gamepad.log', row('input-signal-activity', end)), (member, row('input-idle-window', end))])
        for name, extra in (('outside', b''), ('lower-bound', row('input-idle-window', start, 0)),
                            ('unusable-time', row('input-idle-window', 'invalid', 0))):
            with self.subTest(name=name):
                off = self.make_zip('possible-window-off-' + name, [(EXPORT_MANIFEST_NAME, self.manifest(
                    detail=OFF_FIELDS + timeline('2026-12-06T01:48:59.000 off settings-save pid=37'))),
                    ('virtual-gamepad.log', row('input-signal-activity', start)), (member, older + upper + extra)])
                report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True,
                                    off_virtual_local_window=off_window, on_virtual_local_window=on_window)
                self.assertEqual(report['state'], 'candidate-pair')
                review = report['virtualPairOptimizationReviewV1']
                self.assertEqual(review['state'], 'resolve-evidence-gaps')
                self.assertEqual(review['blockers'], ['running-build-verification-not-requested'] +
                                 (['off:retained-evidence-gap-indicated'] if extra else []))
                arm = report['virtualPairPeriodicObservationsV1']['off']
                selected = next(m for m in arm['members'] if m['member'] == member)
                self.assertEqual(selected['observedInWindowRows'], 0)
                self.assertEqual(selected['coverageWarnings'], ['periodic-writer-unresolved'] if extra else [])
                footprint = selected['periodicFootprintV1']
                self.assertEqual(footprint['unplacedPeriodicRows'], 2 + int(bool(extra)))
                self.assertEqual(footprint['possibleWindowUnplacedPeriodicRows'], int(bool(extra)))
                self.assertEqual(footprint['possibleWindowUnplacedPeriodicRawBytes'], len(extra))
                retained = next(m for m in report['retainedLaneEvidenceV1']['off']['members'] if m['member'] == member)
                group, = retained['virtualPeriodicLocalWindowV1']['groups']
                self.assertEqual(group['example']['line'], 1)
                if extra:
                    e = group['unplacedPossibleWindowV1']['example']
                    self.assertEqual(e['line'], 3)
                    self.assertEqual(verify_line(off, e['archiveSha256'], member, 0, e['line'], e['byteOffset'],
                                                 e['byteLength'], e['rawLineSha256'])['state'], 'verified-line-bytes')
                else:
                    self.assertNotIn('unplacedPossibleWindowV1', group)

    def test_periodic_writer_boundary_warnings_do_not_erase_retained_observations(self):
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        window = parse_device_local_window(start, end)
        event, sample = 'virtual-gamepad.log', 'virtual-gamepad-samples.log'
        sample_field, event_field = 'virtualGamepadSamplesWriterBoundary', 'virtualGamepadWriterBoundary'
        row = dict(event='input-idle-window', writerEnvelopeSchema=1, writerPid=37,
                   writerProcessCreation100ns='134409080606891189', time=start)
        raw = (json.dumps(row) + '\n').encode()
        copy = dict(schema=1, scope='original-shared-copy-calls-only', stage='copied',
                    sourceSizeKnown=True, readCalls=1, writeCalls=1, destinationCreated=True,
                    copyComplete=True, sourceStabilityProven=False, durableWriteProven=False,
                    resourceReturnProven=False)
        volumes = [(event, b'{}\n', {event_field: 'captured-under-writer-lock'}, None),
                   (sample, raw, {sample_field: 'flush-failed'}, 'flush-failed'),
                   (sample + '.1', b'{}\n', {sample_field: 'captured-under-writer-lock'}, 'inconsistent'),
                   (sample + '.previous', b'{}\n', {}, None)]
        files = [dict(entry=name, bytes=len(data), originalBytesRetained=True,
                      copyObservation=dict(copy, sourceBytesAtOpen=len(data), successfulReadBytes=len(data),
                                           successfulWriteBytes=len(data), **fields))
                 for name, data, fields, _ in volumes]
        snapshot = dict(schemaVersion=1, evidenceScope='actual-staged-files', files=files)
        on = self.make_zip('boundary-warning-on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS)),
            ('log-export-snapshot.json', json.dumps(snapshot)), *((name, data) for name, data, _, _ in volumes)])
        off = self.make_zip('boundary-legacy-off', [(EXPORT_MANIFEST_NAME, self.manifest()),
            ('log-export-snapshot.json', json.dumps(dict(snapshot, files=[dict(files[1],
                copyObservation={k: v for k, v in files[1]['copyObservation'].items() if k != sample_field})]))),
            (sample, b' ' * (len(raw) - 3) + b'{}\n')])
        report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True,
                            off_virtual_local_window=window, on_virtual_local_window=window)
        self.assertEqual(report['state'], 'candidate-pair')
        view = report['virtualPairPeriodicObservationsV1']
        self.assertEqual(view['on']['observationState'], 'bound-rows-observed')
        self.assertEqual(view['on']['retainedCoverageState'], 'selected-volumes-readable-history-unproven')
        by_name = {m['member']: m for m in view['on']['members']}
        for i, (name, _, _, warning) in enumerate(volumes):
            m = by_name[name]
            witness = m['exportMemberPresenceV1']['copyObservationV1']
            self.assertEqual((witness['state'], witness['packedSizeComparison'], witness['fileRowIndex']),
                             ('reported-complete', 'same-size', i))
            self.assertEqual(m['writerBoundaryWarnings'], [dict(field=sample_field, state=warning)] if warning else [])
        self.assertEqual((by_name[sample]['observedInWindowRows'], by_name[sample]['observedInWindowRawBytes']),
                         (1, len(raw)))
        legacy = next(m for m in view['off']['members'] if m['member'] == sample)
        self.assertEqual(legacy['exportMemberPresenceV1']['copyObservationV1']['writerBoundaries'][sample_field],
                         {'state': 'not-recorded'})
        self.assertEqual(legacy['writerBoundaryWarnings'], [])
        self.assertEqual([item for item in report['virtualPairOptimizationReviewV1']['blockers']
                          if ':writer-boundary-' in item],
                         [f'on:{sample}:writer-boundary-flush-failed', f'on:{sample}.1:writer-boundary-inconsistent'])

    def test_pair_periodic_observation_does_not_hide_staged_missing_volume(self):
        start, end = '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000'
        window = parse_device_local_window(start, end)
        member = 'virtual-gamepad-samples.log'
        rotated = member + '.1'
        row = dict(event='input-idle-window', writerEnvelopeSchema=1, writerPid=37,
                   writerProcessCreation100ns='134409080606891189', time=start)
        snapshot = dict(schemaVersion=1, evidenceScope='actual-staged-files',
                        files=[dict(entry=rotated, originalBytesRetained=True)])
        off = self.make_zip('periodic-unreported-off', [(EXPORT_MANIFEST_NAME, self.manifest())])
        on = self.make_zip('periodic-partial-on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS)),
            ('log-export-snapshot.json', json.dumps(snapshot)), (member, json.dumps(row) + '\n')])
        report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True,
                            off_virtual_local_window=window, on_virtual_local_window=window)
        view = report['virtualPairPeriodicObservationsV1']
        self.assertEqual(view['off']['observationState'], 'no-bound-rows-observed')
        self.assertEqual(view['off']['retainedCoverageState'], 'no-selected-retained-volumes-readable')
        self.assertEqual(view['off']['discoveryReceipt']['state'], 'missing')
        self.assertEqual(view['on']['observationState'], 'bound-rows-observed')
        self.assertEqual(view['on']['retainedCoverageState'], 'retained-evidence-gap-indicated')
        missing = next(m for m in view['on']['members'] if m['member'] == rotated)
        self.assertEqual(missing['exportMemberPresenceV1']['snapshot'], 'reported-bytes-retained')
        self.assertEqual(missing['coverageWarnings'], ['staged-claimed-retained-but-missing'])

    def test_pair_action_windows_keep_retained_content_and_bind_each_archive(self):
        off_from, off_to = '2026-12-06T01:50:00+08:00', '2026-12-05T17:51:00Z'
        on_from, on_to = '2026-12-05T17:51:00Z', '2026-12-05T17:52:00Z'
        t, _ = parse_cost_capture_window(off_from, off_to)
        instance, stamp = 'a' * 32, '2026-12-05T17:50:00Z'
        fan = dict(processId=55, hostInstanceId=instance, runId=f'fan-host:55:{instance}',
                   timestampUtc=stamp, atUtc=stamp, eventName='hc-operation.timeout')
        cost = dict(t=t, writerPid=55, writerBirthFileTime='123', windowMs=1000, frames=30,
                    hostInstanceId='fixture', epoch=2, powerGeneration=3, runId='fixture',
                    msiCostWindowDeferred=dict(version=4, logBudgetPolicy='VC-MSI-COST-LOG-BUDGET-20261024-R1',
                                               recordMaxBytes=16384, runId='fixture', emittedAtUtc=on_from))
        virtual = dict(event='input-idle-window', writerEnvelopeSchema=1, writerPid=37,
                       writerProcessCreation100ns='134409080606891189', time='2026-12-06T01:50:00.000')
        logs = [(name, (json.dumps(row) + '\n').encode())
                for name, row in [('fan-host-fault.log', fan), ('input-host-cost.log', cost),
                                  ('virtual-gamepad-samples.log', virtual)]]
        off = self.make_zip('action-off', [(EXPORT_MANIFEST_NAME, self.manifest()), *logs])
        on = self.make_zip('action-on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS)), *logs])
        receipt_path = self.directory / 'delivery.json'
        receipt_path.write_text(json.dumps(self.receipt), encoding='utf-8')
        cli = [*FIELD_CLI,
               '--package', str(self.package), '--receipt', str(receipt_path),
               '--high-off', str(off), '--high-on', str(on), '--retained-lane-evidence']
        windows = ['--off-action-window', off_from, off_to, '--on-action-window', on_from, on_to]
        local = ['--off-virtual-local-window', '2026-12-06T01:50:00.000', '2026-12-06T01:51:00.000',
                 '--on-virtual-local-window', '2026-12-06T01:51:00.000', '2026-12-06T01:52:00.000']
        run = self.run_cli(cli + windows + local, capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        result = json.loads(run.stdout)
        self.assertEqual(result['state'], 'candidate-pair')
        for label, archive in (('off', off), ('on', on)):
            gate = result['virtualGateLocalWindowV1'][label]
            self.assertEqual((gate['expectedGate'], gate['state'], gate['zipSha256']),
                             (label, 'timeline-unqualified', hashlib.sha256(archive.read_bytes()).hexdigest()))
        self.assertEqual(result['virtualPairWindowChecksV1']['warnings'],
                         ['off:action-and-virtual-wall-bounds-differ', 'off:action-offset-changed-within-window',
                          'on:action-and-virtual-wall-bounds-differ', 'off:timeline-unqualified',
                          'on:timeline-unqualified'])
        self.assertEqual(result['virtualPairWindowChecksV1']['sameReportedWriterOverlapMs'], 0)
        observations = result['virtualPairPeriodicObservationsV1']
        self.assertEqual(observations['warnings'], ['off:retained-periodic-rows-in-window',
                                                    'on:no-bound-retained-periodic-rows-in-window'])
        for label, archive in (('off', off), ('on', on)):
            self.assertEqual(observations[label]['zipSha256'], hashlib.sha256(archive.read_bytes()).hexdigest())
        actual_windows = result['retainedPairActionWindowsV1']
        self.assertEqual(actual_windows['comparison'], dict(state='no-overlap-or-duration-warning',
                             durationMs=dict(off=60000, on=60000), overlapMs=0, warnings=[]))
        for arm, archive, bounds, state in (('off', off, (off_from, off_to), 'in-window'),
                                             ('on', on, (on_from, on_to), 'before-window')):
            expected = parse_cost_capture_window(*bounds)
            actual = actual_windows[arm]
            self.assertEqual((actual['startUtcEpochMs'], actual['endUtcEpochMsExclusive']), expected)
            self.assertEqual(actual['zipSha256'], hashlib.sha256(archive.read_bytes()).hexdigest())
            members = {m['member']: m for m in result['retainedLaneEvidenceV1'][arm]['members']}
            self.assertEqual(members['input-host-cost.log']['inputHostCostCaptureWindowV1']['groups'][state]['rows'], 1)
            group, = members['fan-host-fault.log']['fanHostReceiptWindowV1']['groups']
            self.assertEqual((group['timeState'], group['rows']), (state, 1))
            virtual_group, = members['virtual-gamepad-samples.log']['virtualPeriodicLocalWindowV1']['groups']
            self.assertEqual((virtual_group['timeState'], virtual_group['rows']), (state, 1))
            lane_group, = members['virtual-gamepad-samples.log']['virtualLaneLocalWindowV1']['groups']
            self.assertEqual((lane_group['kind'], lane_group['timeState'], lane_group['rows']),
                             ('periodic-sample', state, 1))
        comparison = {r['member']: r['state'] for r in result['retainedPairMemberComparisonV1']['members']}
        self.assertEqual(comparison['input-host-cost.log'], 'same-retained-content')
        self.assertEqual(comparison['fan-host-fault.log'], 'same-retained-content')
        overlap_bounds = ['--off-action-window', off_from, off_to, '--on-action-window',
                          '2026-12-05T17:50:30Z', on_to]
        overlap = self.run_cli(cli + overlap_bounds, capture_output=True, text=True)
        self.assertEqual(overlap.returncode, 0, overlap.stderr)
        overlap_report = json.loads(overlap.stdout)
        self.assertEqual(overlap_report['state'], 'candidate-pair')
        self.assertEqual(overlap_report['retainedPairActionWindowsV1']['comparison'],
                         dict(state='review-required', durationMs=dict(off=60000, on=90000), overlapMs=30000,
                              warnings=['overlapping-operator-utc-windows', 'different-operator-utc-durations']))
        blockers = overlap_report['virtualPairOptimizationReviewV1']['blockers']
        self.assertIn('overlapping-operator-utc-windows', blockers)
        self.assertIn('different-operator-utc-durations', blockers)
        self.assertNotIn('overlapping-operator-utc-windows', result['virtualPairOptimizationReviewV1']['blockers'])
        for invalid in (cli + windows[:3], cli[:-1] + windows, cli + local[:3]):
            rejected = self.run_cli(invalid, capture_output=True, text=True)
            self.assertEqual(rejected.returncode, 2, rejected.stderr)
        rejected = self.run_cli(cli[:-3] + ['--high-on', str(off), '--retained-lane-evidence'] + windows,
                                  capture_output=True, text=True)
        self.assertEqual(rejected.returncode, 1, rejected.stderr)
        rejected_report = json.loads(rejected.stdout)
        self.assertNotIn('retainedPairActionWindowsV1', rejected_report)
        self.assertNotIn('retainedLaneEvidenceV1', rejected_report)

    def test_pair_compares_retained_member_bytes_without_same_writer_delta(self):
        cost = b'{"writerPid":19,"windowMs":1000,"frames":3}\n' * 16
        off = self.make_zip('off-members', [(EXPORT_MANIFEST_NAME, self.manifest()),
            ('input-host-cost.log', cost), ('native-detail.log', b''),
            ('native-lifecycle.log', b'{"event":"first"}\n'),
            ('virtual-gamepad.log', b'{}\n')])
        on = self.make_zip('on-members', [(EXPORT_MANIFEST_NAME, self.manifest(birth='93', detail=ON_FIELDS)),
            ('input-host-cost.log', cost), ('native-detail.log', b''),
            ('native-lifecycle.log', b'{"event":"other"}\n'),
            ('native-lifecycle.log.1', b'{"event":"first"}\n'),
            ('native-lifecycle.log.previous', b'{"event":"first"}\n'),
            ('virtual-gamepad-samples.log', b'{}\n'), ('yeman-fan-host-runtime.3.log', b'{}\n')],
                           compression=zipfile.ZIP_DEFLATED)
        result = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True)
        self.assertEqual(result['state'], 'candidate-pair')
        self.assertEqual(result['retainedPairDeltaV1']['state'], 'different-reported-writers')
        view = result['retainedPairMemberComparisonV1']
        self.assertEqual(view['offArchiveSha256'], hashlib.sha256(off.read_bytes()).hexdigest())
        self.assertEqual(view['onArchiveSha256'], hashlib.sha256(on.read_bytes()).hexdigest())
        rows = {row['member']: row for row in view['members']}
        self.assertEqual(rows['input-host-cost.log']['state'], 'same-retained-content')
        self.assertEqual(rows['input-host-cost.log']['on']['memberSha256'], hashlib.sha256(cost).hexdigest())
        with zipfile.ZipFile(on) as archive:
            cost_compressed = archive.getinfo('input-host-cost.log').compress_size
        self.assertEqual(rows['input-host-cost.log']['off']['compressedBytes'], len(cost))
        self.assertEqual(rows['input-host-cost.log']['on']['compressedBytes'], cost_compressed)
        self.assertLess(cost_compressed, len(cost))
        self.assertEqual(rows['native-detail.log']['state'], 'both-empty')
        self.assertEqual(rows['native-lifecycle.log']['state'], 'different-retained-content')
        self.assertEqual(view['sameContentAcrossMemberNames'], [dict(logFamily='native-lifecycle.log',
            memberBytes=len(b'{"event":"first"}\n'), memberSha256=hashlib.sha256(b'{"event":"first"}\n').hexdigest(),
            offMembers=['native-lifecycle.log'], onMembers=['native-lifecycle.log.1', 'native-lifecycle.log.previous'])])
        for name, off_state in (('virtual-gamepad-samples.log', 'missing-member'),
                                ('yeman-fan-host-runtime.3.log', 'not-selected')):
            self.assertEqual(rows[name]['state'], 'not-comparable')
            self.assertEqual(rows[name]['off']['state'], off_state)
            self.assertNotIn('compressedBytes', rows[name]['off'])

    def test_win4_single_export_binds_recovery_marker_and_retained_evidence(self):
        receipt = self.recovery_receipt(b'recovery targetProcessCreation100ns marker')
        fields = self.manifest(detail=OFF_FIELDS + b'fanDiagnosticEnabled=0\n')
        field = self.make_zip('win4', [(EXPORT_MANIFEST_NAME, fields),
                                       ('recovery-service.log', b'{"event":"service-started","pid":37,"targetPid":99,"targetProcessCreation100ns":"92"}\n')])
        report = check_recovery_field(self.package, receipt, field)
        self.assertEqual(report['state'], 'candidate-recovery-export')
        self.assertEqual(report['fieldExport']['exportFanDiagnosticV1']['state'], 'off')
        retained = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        self.assertEqual(retained['recovery-service.log']['recoveryTargetVolumeV1'][0]['targetIdentity'], 'target-other-pid')

    def test_win4_window_keeps_skip_distinct_from_restart_and_requests_low_frequency_evidence(self):
        from check_log_field_inputs import recovery_collection_decision
        def group(event, *, relation='in-window', target='target-not-reported', **values):
            return dict(event=event, windowRelation=relation, targetIdentity=target, rows=1, **values)

        review = dict(qualification='candidate-only',
                      exportClock=dict(state='no-late-start-warning', endState='no-late-end-warning'),
                      serviceCoverage=dict(state='measured-retained-member', coverageWarnings=[]),
                      indexedReceipts=dict(groups=[group('unresponsive-confirmed'),
                          group('exit-intent-probe', exitIntentProbeState='signalled'),
                          group('restart-skipped-intentional-exit'),
                          group('restart-attempt', relation='at-or-after-window'),
                          group('service-exited')]))
        result = recovery_collection_decision(review)
        self.assertEqual(result['state'], 'review-existing-low-frequency-intentional-skip')
        self.assertEqual(result['inWindowDecisionRowsV1']['restart-skipped-intentional-exit'], 1)
        self.assertNotIn('restart-attempt', result['inWindowDecisionRowsV1'])
        self.assertEqual(result['inWindowExitIntentProbeRowsV1'], {'signalled': 1})
        self.assertEqual(result['highFrequency'], 'keep-off')
        self.assertFalse(result['restartOutcomeProven'])
        self.assertEqual(recovery_collection_decision(dict(review, qualification='diagnostic-only-not-admitted'))['state'],
                         'collect-qualified-recovery-build')
        self.assertEqual(recovery_collection_decision(dict(review, serviceCoverage={'state':'measured-retained-member',
                         'coverageWarnings':['unterminated-tail']}))['state'], 'resolve-low-frequency-service-window-coverage')
        self.assertEqual(recovery_collection_decision(dict(review, exportClock={'state':'no-late-start-warning',
                         'endState':'window-end-beyond-export-stamp-second'}))['state'], 'resolve-low-frequency-service-window-coverage')
        for events, expected in (
                ([group('restart-attempt')], 'review-existing-low-frequency-restart-chain'),
                ([group('restart-result')], 'review-existing-low-frequency-restart-chain'),
                ([group('recovery-restart-started')], 'review-existing-low-frequency-restart-chain'),
                ([group('recovery-restart-allowed'), group('recovery-ui-stall-confirmed')],
                 'review-low-frequency-recovery-authorization-without-attempt-or-start'),
                ([group('recovery-deferred-lifecycle')], 'review-low-frequency-recovery-lifecycle-deferral'),
                ([group('restart-skipped-intentional-exit'), group('restart-attempt')],
                 'review-separate-low-frequency-skip-and-restart-receipts'),
                ([group('unresponsive-confirmed')], 'collect-missing-low-frequency-recovery-decision-and-target'),
                ([group('service-exited')], 'collect-missing-low-frequency-recovery-decision-and-target'),
                ([group('restart-attempt', relation='local-time-unqualified')],
                 'resolve-low-frequency-recovery-receipt-timestamps')):
            with self.subTest(events=events):
                decision = recovery_collection_decision(dict(review,indexedReceipts=dict(groups=events)))
                self.assertEqual(decision['state'],expected)
                self.assertFalse(decision['restartOutcomeProven'])

    def test_win4_strict_recovery_uses_embedded_reference_and_exact_export_writer(self):
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_AVAILABILITY, RUNNING_NATIVE_SCOPE
        marker = NATIVE_BUILD_MARKER + 'a'*64
        exe = b'fixture executable\0' + marker.encode() + b'\0'
        self.native = hashlib.sha256(exe).hexdigest()
        sidecar = dict(schema='ymcc.native-build-identity.v1', nativeBuildId='a'*64, nativeSha256=self.native)
        self.package = self.make_zip('recovery-package', [('YeManCC/YeManCC.exe', exe),
            ('YeManCC/native-build-identity.json', json.dumps(sidecar))])
        receipt = self.recovery_receipt(b'targetProcessCreation100ns marker')
        receipt['nativeSha256'] = self.native
        raw = self.manifest()
        op, = [json.loads(r.split(b'=',1)[1]) for r in raw.splitlines() if r.startswith(b'exportOperation=')]
        good = dict(schemaVersion=1,evidenceScope=RUNNING_NATIVE_SCOPE,markerKnown=True,compiledMarker=marker,
                    writerPid=37,writerProcessCreation100ns=op['writerProcessCreation100ns'])
        for running, expected in ((good,'candidate-recovery-export'), (None,'not-admitted'),
                (dict(good,compiledMarker=NATIVE_BUILD_MARKER+'b'*64),'not-admitted'),
                (dict(good,writerProcessCreation100ns='92'),'not-admitted')):
            entries = [(EXPORT_MANIFEST_NAME, raw)]
            if running:
                entries.append((RUNNING_NATIVE_AVAILABILITY,json.dumps(dict(exportOperation=op,runningNativeBuild=running))))
            field = self.make_zip('win4-runtime',entries)
            report = check_recovery_field(self.package, receipt, field, require_running_build=True, include_retained_lanes=True)
            self.assertEqual(report['state'], expected)
            self.assertEqual(report['runningNativePackageReferenceV1']['state'], 'verified-package-sidecar-and-embedded-exe')
            self.assertEqual(report['retainedLaneQualification'],
                             'candidate-only' if expected=='candidate-recovery-export' else 'diagnostic-only-not-admitted')
        from datetime import datetime
        window = tuple(datetime.fromisoformat('2026-12-06T16:08:' + s) for s in ('56.000', '57.000'))
        entries = [(EXPORT_MANIFEST_NAME, raw), (RUNNING_NATIVE_AVAILABILITY,
                    json.dumps(dict(exportOperation=op,runningNativeBuild=good)))]
        skip = b'{"event":"restart-skipped-intentional-exit","time":"2026-12-06T16:08:56.125"}\n'
        untimed = b'{"event":"restart-attempt","time":"invalid"}\n'
        start = b'{"event":"recovery-deferred-lifecycle","beat":"start","time":"2026-12-06T16:08:56.125"}\n'
        for service_entries, expected in (
                ([('recovery-service.log.1',skip)], 'review-existing-low-frequency-intentional-skip'),
                ([('recovery-service.log.1',skip),('recovery-service.log.prev',untimed)],
                 'resolve-low-frequency-recovery-receipt-timestamps'),
                ([('recovery-service.log.1',skip),('recovery-service.log.previous',b'{')],
                 'resolve-low-frequency-service-window-coverage')):
            with self.subTest(service_members=[name for name,_ in service_entries]):
                field = self.make_zip('win4-rotated-recovery', entries + service_entries)
                report = check_recovery_field(self.package, receipt, field, require_running_build=True,
                                              include_retained_lanes=True, recovery_local_window=window)
                self.assertEqual(report['state'], 'candidate-recovery-export')
                review = report['recoveryWindowReviewV1']
                self.assertEqual(review['serviceCoverage']['state'], 'missing-member')
                self.assertEqual(review['nextEvidenceDecisionV1']['state'], expected)
                self.assertEqual(review['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                self.assertEqual(review['nextEvidenceDecisionV1']['inWindowDecisionRowsV1'],
                                 {'restart-skipped-intentional-exit':1})
                groups = review['serviceMembersV1'][1]['indexedReceipts']['groups']
                self.assertEqual(groups[0]['examples'][0]['member'], 'recovery-service.log.1')
                self.assertEqual(groups[0]['examples'][0]['rawLineSha256'], hashlib.sha256(skip).hexdigest())
        attempt = untimed.replace(b'invalid', b'2026-12-06T16:08:56.500')
        for extras, omitted, state in (
                ([('recovery-service.log.2', attempt), ('nested/recovery-service.log.2', attempt)], 0,
                 'review-separate-low-frequency-skip-and-restart-receipts'),
                ([(f'recovery-service.log.{i}', attempt) for i in range(2, 7)], 1,
                 'resolve-low-frequency-service-window-coverage')):
            with self.subTest(extra_service_omitted=omitted):
                field = self.make_zip('win4-extra-recovery', entries + [('recovery-service.log.1', skip)] + extras)
                report = check_recovery_field(self.package, receipt, field, require_running_build=True,
                                              include_retained_lanes=True, recovery_local_window=window)
                review = report['recoveryWindowReviewV1']
                coverage = review['recoveryReceiptMemberCoverageV1']
                self.assertEqual(coverage['omittedExtraMemberCount'], omitted)
                self.assertEqual(len(coverage['selectedExtraMembers']), 4 if omitted else 1)
                decision = review['nextEvidenceDecisionV1']
                self.assertEqual(decision['state'], state)
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['restartOutcomeProven'])
                self.assertEqual(decision['inWindowDecisionRowsV1'], {
                    'restart-skipped-intentional-exit': 1, 'restart-attempt': 4 if omitted else 1})
                example = review['serviceMembersV1'][4]['indexedReceipts']['groups'][0]['examples'][0]
                self.assertEqual(example['member'], 'recovery-service.log.2')
                self.assertEqual(example['rawLineSha256'], hashlib.sha256(attempt).hexdigest())
        current_attempt = dict(event='restart-attempt', time='2026-12-06T16:08:56.500',
                               targetPid=op['writerPid'], targetProcessCreation100ns=op['writerProcessCreation100ns'])
        foreign_skip = dict(json.loads(skip), targetPid=op['writerPid'], targetProcessCreation100ns='1')
        for rows, expected in (
                ([foreign_skip], 'review-other-target-recovery-receipts-without-export-writer-decision'),
                ([foreign_skip, current_attempt, json.loads(skip)], 'review-existing-low-frequency-restart-chain')):
            with self.subTest(target_rows=rows):
                data = b''.join(json.dumps(row).encode() + b'\n' for row in rows)
                field = self.make_zip('win4-recovery-target-buckets', entries + [('recovery-service.log', data)])
                report = check_recovery_field(self.package, receipt, field, require_running_build=True,
                                              include_retained_lanes=True, recovery_local_window=window)
                decision = report['recoveryWindowReviewV1']['nextEvidenceDecisionV1']
                buckets = decision['inWindowReceiptsByTargetIdentityV1']
                self.assertEqual(buckets['target-same-pid-other-birth']['decisionRows'],
                                 {'restart-skipped-intentional-exit': 1})
                if len(rows) > 1:
                    self.assertEqual(buckets['target-is-export-writer']['decisionRows'], {'restart-attempt': 1})
                    self.assertEqual(buckets['target-not-reported']['decisionRows'], {'restart-skipped-intentional-exit': 1})
                self.assertEqual(decision['state'], expected)
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['restartOutcomeProven'])
        field = self.make_zip('win4-deferred-recovery', entries + [
            ('recovery-service.log.1', start + start.replace(b'"start"', b'"continue"') +
             start.replace(b'"start"', b'"window-exceeded"'))])
        report = check_recovery_field(self.package, receipt, field, require_running_build=True,
                                      include_retained_lanes=True, recovery_local_window=window)
        review = report['recoveryWindowReviewV1']
        decision = review['nextEvidenceDecisionV1']
        self.assertEqual(decision['state'], 'review-low-frequency-recovery-lifecycle-deferral')
        self.assertEqual(decision['inWindowDecisionRowsV1'], {'recovery-deferred-lifecycle':2})
        self.assertEqual([g['lifecycleDeferralBoundary'] for g in review['serviceMembersV1'][1]
                          ['indexedReceipts']['groups']], ['start','window-exceeded'])
        receipt['packageMembers']['YeManRecoveryService.exe']['sha256'] = 'd'*64
        with self.assertRaisesRegex(ValueError, 'Recovery EXE does not match'):
            check_recovery_field(self.package, receipt, field, require_running_build=True)

    def test_win4_single_export_rejects_missing_recovery_marker(self):
        receipt = self.recovery_receipt(b'old recovery service')
        field = self.make_zip('win4-old', [(EXPORT_MANIFEST_NAME, self.manifest())])
        with self.assertRaisesRegex(ValueError, 'lacks target identity'):
            check_recovery_field(self.package, receipt, field)

    def test_win4_diagnostic_read_does_not_admit_an_old_build(self):
        receipt = self.recovery_receipt(b'targetProcessCreation100ns marker')
        manifest = self.manifest().replace(self.native.upper().encode(), b'0' * 64)
        raw = b'{"event":"target-exited","targetPid":37,"targetProcessCreation100ns":"134409080606891189"}\n'
        field = self.make_zip('win4-old-diagnostic', [(EXPORT_MANIFEST_NAME, manifest),
                                                       ('recovery-service.log', raw)])
        self.assertNotIn('retainedLaneEvidenceV1', check_recovery_field(self.package, receipt, field))
        receipt_path = self.directory / 'recovery-receipt.json'
        receipt_path.write_text(json.dumps(receipt), encoding='utf-8')
        run = self.run_cli([*FIELD_CLI,
                              '--package', str(self.package), '--receipt', str(receipt_path), '--win4-recovery',
                              str(field), '--retained-lane-evidence'], capture_output=True, text=True)
        self.assertEqual(run.returncode, 1, run.stderr)
        report = json.loads(run.stdout)
        self.assertEqual(report['state'], 'not-admitted')
        self.assertEqual(report['retainedLaneQualification'], 'diagnostic-only-not-admitted')
        member = next(m for m in report['retainedLaneEvidenceV1']['members'] if m['member'] == 'recovery-service.log')
        group, = member['recoveryTargetVolumeV1']
        self.assertEqual(group['example']['rawLineSha256'], hashlib.sha256(raw).hexdigest())

    def test_win4_adaptation_match_requires_exact_request_power_and_writer(self):
        receipt = self.recovery_receipt(b'targetProcessCreation100ns marker')
        birth = '134409080606891189'
        context = dict(requestId=1, powerGeneration=42, stage='cold-return-begin')

        def line(row):
            return json.dumps(row).encode() + b'\n'

        def witness(lifetime=birth, power=42, conflict=False):
            producer = dict(coldHistoricalReturn=True, resultScope='execution-only', pending=True,
                            returned=False, gameInputVerified=False)
            if conflict:
                producer['requestId'] = 2
            category = 'virtual-step-witness'
            event = 'input-host-switch-execution'
            return line(dict(event='virtual-adaptation-witness', schema='ymcc.model-adaptation/1', category=category,
                             writerPid=37, writerProcessCreation100ns=lifetime, journalWriterCopiesV1=1,
                             producerIdentityCopiesV1=(1 << 5) | (1 << 10),
                             uniqueKey=dict(schema=1, category=category,
                                            identity=dict(context, powerGeneration=power, event=event)),
                             firstSample=dict(observedFrom=event, producer=producer)))

        native = line(dict(context, event='input-host-cold-return', stage='execution-deferred', pid=37,
                           writerProcessCreation100ns=birth, gameInputVerified=False))
        journal = witness() + witness(lifetime='93') + witness(power=43) + witness(conflict=True)
        field = self.make_zip('win4-step', [(EXPORT_MANIFEST_NAME, self.manifest()),
                                           ('native-lifecycle.log', native), ('virtual-adaptation.log', journal)])
        report = check_recovery_field(self.package, receipt, field)
        match, = report['reportedColdReturnAdaptationMatchesV1']['matches']
        self.assertEqual((match['pid'], match['creation100ns'], match['requestId'], match['powerGeneration']),
                         (37, birth, 1, 42))
        row, = match['adaptation']
        self.assertEqual((row['stage'], row['returned'], row['gameInputField'], row['example']['line']),
                         ('cold-return-begin', 'reported-false', 'reported-false', 1))
        members = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        self.assertEqual(members['virtual-adaptation.log']['adaptationColdReturnVolumeV1']['unqualifiedRows'], 1)

    def test_win4_matches_historical_target_only_with_complete_same_row_identity(self):
        receipt = self.recovery_receipt(b'recovery targetProcessCreation100ns marker')

        def line(**values):
            return json.dumps(values).encode() + b'\n'

        def cold(pid, birth):
            return line(event='input-host-cold-return', stage='execution-deferred', pid=pid,
                        writerProcessCreation100ns=birth)

        field = self.make_zip('win4-reopened', [
            (EXPORT_MANIFEST_NAME, self.manifest()),
            ('native-lifecycle.log', cold(99, '92') + cold(99, '93') + cold(37, '134409080606891189')),
            ('native-lifecycle.log.1', cold(99, '92')),
            ('recovery-service.log', line(event='service-started', pid=72, targetPid=99, targetProcessCreation100ns='92') +
             line(event='target-exited', pid=72, targetPid=99, targetProcessCreation100ns='92') +
             line(event='service-started', pid=99, targetPid=99, targetProcessCreation100ns=None) +
             line(event='target-exited', pid=37, writerProcessCreation100ns='134409080606891189'))])
        report = check_recovery_field(self.package, receipt, field)
        match, = report['exactRecoveryTargetToNativeWriterV1']['matches']
        self.assertEqual((match['pid'], match['creation100ns']), (99, '92'))
        self.assertEqual([(e['member'], e['line']) for e in match['nativeExamples']],
                         [('native-lifecycle.log', 1), ('native-lifecycle.log.1', 1)])
        self.assertEqual([e['line'] for e in match['recoveryExamples']], [1, 2])
        self.assertTrue(all(e['archiveSha256'] == report['fieldExport']['zipSha256']
                            for e in match['nativeExamples'] + match['recoveryExamples']))

    def test_pair_source_open_counts_are_not_delivery_proof(self):
        name = 'virtual-gamepad.log'
        def arm(tag, first=False, *, opened=15, deleted=0, tick='460', flush=True, foreign=False,
                rotations=None, replace=False, sibling_tick=None, sibling_size=None, callbacks=None):
            manifest = self.manifest('1' if first else '2', tick='240' if first else '400',
                                     detail=ON_FIELDS if first else OFF_FIELDS)
            op = json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
            before = 10 if first else 14
            clear = dict(count=0, acceptedAtLast=0, scope='local-deleteCurrent-or-domainClear;active-file-only')
            slot = dict(file=name, failureObservations=0, counterSaturated=False, pendingRows=0,
                streamOpen=True, streamGood=True, first=None, last=None,
                appendActivityV1=dict(calls=before, streamAcceptedLines=before, activeFileDeletesV1=clear,
                    scope='writer-instance-cumulative;before-flush;not-durability-or-retained-rows'))
            receipt = dict(schemaVersion=1, evidenceScope='discovery-before-snapshot-not-packed-byte-proof',
                exportOperation=op, files=[], bufferedNativeLogEvidence=dict(schemaVersion=1, writerPid=37,
                counterLimit=2**53-1, domainSnapshotTickMs='250' if first else '410',
                evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
                snapshotAtomicAcrossSinks=False, fileWriteProof=False, sinks=[slot]))
            line = json.dumps(dict(event='fixture', writerEnvelopeSchema=1, writerPid=39 if foreign else 37,
                                   writerProcessCreation100ns=op['writerProcessCreation100ns'])).encode()+b'\n'
            payload = (b'' if replace else b'{}\n') + (b'' if first else line*2)
            size = len(payload)
            copy = dict(schema=1, scope='original-shared-copy-calls-only', stage='copied',
                sourceSizeKnown=True, sourceBytesAtOpen=size, successfulReadBytes=size,
                successfulWriteBytes=size, readCalls=1, writeCalls=1, destinationCreated=True,
                copyComplete=True, sourceStabilityProven=False, durableWriteProven=False,
                resourceReturnProven=False, virtualGamepadWriterBoundary='captured-under-writer-lock')
            snap = dict(schemaVersion=1, evidenceScope='actual-staged-files',
                archiveAttemptContext=dict(schema=1, attempt=1, maxAttempts=2, exportOperation=op,
                                           scope='ordinary-export-staging-attempt;diagnostic-only'),
                files=[dict(entry=name, listIndex=0, bytes=size, originalBytesRetained=True, copyObservation=copy)],
                virtualEventOpenV1=dict(schema=1, listIndex=0, tickMs=tick, calls=opened, streamAcceptedLines=opened,
                    flushReturned=flush, scope=name+';writer-cumulative-after-source-open;not-durability',
                    activeFileDeletesV1=dict(clear,count=deleted,acceptedAtLast=14 if deleted else 0)))
            if rotations is not None:
                start,end=rotations
                slot['rotationObservationsV1']=dict(attempts=start,reopenedBelowLimit=start,reopenedAtOrAboveLimit=0)
                snap['virtualEventOpenV1']['rotationAtOpenV1']=dict(attempts=end,reopenedBelowLimit=end,reopenedAtOrAboveLimit=0)
            if callbacks:
                prior,current=callbacks
                if prior is not None:
                    slot['rotationCallsV1']=prior
                if current is not None:
                    snap['virtualEventOpenV1']['rotationCallsAtOpenV1']=current
            extra=[]
            if sibling_tick is not None:
                gyro='gyro-motion-samples.log'
                sibling=dict(copy)
                sibling['gyroMotionSamplesWriterBoundary']=sibling.pop('virtualGamepadWriterBoundary')
                snap['files'].append(dict(entry=gyro,listIndex=1,bytes=size,copyObservation=sibling))
                snap['gyroSampleOpenV1']=dict(snap['virtualEventOpenV1'],listIndex=1,tickMs=sibling_tick,
                    scope=gyro+';writer-cumulative-after-source-open;not-durability')
                # Missing delete history disallows a retained-count comparison
                # but does not erase the independently locked source clock.
                del snap['gyroSampleOpenV1']['activeFileDeletesV1']
                receipt['bufferedNativeLogEvidence']['sinks'].append(dict(slot,file=gyro))
                extra.append((gyro,payload[:sibling_size]))
            return self.make_zip(tag, [(EXPORT_MANIFEST_NAME, manifest), (name,payload), *extra,
                ('log-export-availability.json',json.dumps(receipt)),('log-export-snapshot.json',json.dumps(snap))])
        on = arm('open-first', True, opened=13, tick='300')
        def compare(off, early=on):
            pair = check_pair(self.package,self.receipt,off,early,include_retained_lanes=True)
            rows = pair['retainedPairDeltaV1']['virtualRotationSnapshotsV1']['members']
            expected = next(r['sourceOpenComparisonV1'] for r in rows if r['member']==name)
            from measure_log_zip_delta import measure
            direct, = measure(early, off, [name], compare_source_open=True)['members']
            self.assertEqual(direct['sourceOpenComparisonV1'], expected)
            return expected
        off = arm('open-next')
        observed = compare(off)
        self.assertEqual((observed['state'],observed['acceptedBetweenAvailability'],observed['acceptedBetweenOpens'],
                          observed['retainedSuffixLines']),('counts-agree',4,2,2))
        from route_log_field_returns import intake_receipt
        inverted=arm('other-open-first',sibling_tick='459')
        self.assertEqual(intake_receipt(inverted)['writerWindowsV1']['byMember'][name]['sourceOpenV1'],
                         dict(state='open-order-conflict'))
        rejected=dict(state='source-open-unqualified',side='later',reason='open-order-conflict')
        self.assertEqual(compare(inverted),rejected)
        from measure_log_zip_delta import measure
        from zipfile import ZipFile
        opened=[]
        original=ZipFile.open
        def watch(archive,entry,*args,**kwargs):
            opened.append(getattr(entry,'filename',entry))
            return original(archive,entry,*args,**kwargs)
        with patch.object(ZipFile,'open',watch):
            selected,=measure(on,inverted,[name],compare_source_open=True)['members']
        self.assertEqual(selected['sourceOpenComparisonV1'],rejected)
        self.assertNotIn('gyro-motion-samples.log',opened)
        for member in (name,'log-export-availability.json','log-export-snapshot.json'):
            self.assertEqual(opened.count(member),2)
        self.assertEqual(compare(arm('other-open-tie',sibling_tick='460')),observed)
        self.assertEqual(compare(arm('other-open-bad-size',sibling_tick='459',sibling_size=1)),observed)
        early=arm('rot-early',True,opened=13,tick='300',rotations=(0,1))
        stable=compare(arm('rot-stable',rotations=(1,1)),early)
        self.assertEqual(stable['state'],'counts-agree')
        self.assertEqual(stable['rotationBetweenOpensV1']['additionalAttempts'],0)
        later=arm('rot-later',rotations=(2,3))
        changed=compare(later,early)
        self.assertEqual(changed['state'],'rotation-attempt-between-opens')
        self.assertNotIn('acceptedBetweenOpens',changed)
        rot=changed['rotationBetweenOpensV1']
        self.assertEqual((rot['beforeLaterAvailability'],rot['duringLaterExport'],rot['reopenedBelowLimit']),(1,1,2))
        replaced=compare(arm('rot-replaced',rotations=(2,3),replace=True),early)
        self.assertEqual(replaced['state'],'no-exact-lf-suffix')
        self.assertEqual(replaced['rotationBetweenOpensV1'],rot)
        initial=dict(replaced=1,belowLimit=0,sizeErrors=0,replaceErrors=0,lastError=None)
        failed=dict(initial,replaceErrors=1,lastError=dict(stage='replace',code=32,attemptTickMs=365))
        recovered=dict(failed,replaced=2)
        prior=arm('calls-early',True,opened=13,tick='300',rotations=(0,1),callbacks=(None,initial))
        for tag,replace in [('prefix',False),('changed',True)]:
            current=arm('calls-'+tag,rotations=(2,3),callbacks=(failed,recovered),replace=replace)
            windows=compare(current,prior)['rotationBetweenOpensV1']['callbackWindowsV1']
            gap=windows['beforeLaterAvailability']
            self.assertEqual((gap['replaceErrors'],gap['replaced'],gap['lastError']['code']),(1,0,32))
            second=windows['duringLaterExport']
            self.assertEqual((second['replaceErrors'],second['replaced']),(0,1))
            self.assertNotIn('lastError',second)
        partial_calls=compare(current,early)['rotationBetweenOpensV1']['callbackWindowsV1']
        self.assertEqual(partial_calls['beforeLaterAvailability'],dict(state='incomplete'))
        self.assertEqual(partial_calls['duringLaterExport']['replaced'],1)
        conflict=arm('calls-backwards',rotations=(2,3),callbacks=(dict(failed,replaced=0),failed))
        self.assertEqual(compare(conflict,prior)['rotationBetweenOpensV1']['callbackWindowsV1']
                         ['beforeLaterAvailability'],dict(state='counter-conflict'))
        self.assertEqual(compare(arm('rot-regress',rotations=(0,0)),early)['state'],'rotation-counter-conflict')
        self.assertEqual(compare(arm('rot-excess',rotations=(3,3)),early)['state'],'rotation-counter-conflict')
        partial=compare(later)
        self.assertEqual(partial['state'],'rotation-attempt-between-opens')
        self.assertEqual(partial['rotationBetweenOpensV1']['state'],'incomplete')
        self.assertEqual(partial['rotationBetweenOpensV1']['duringLaterExport'],1)
        self.assertNotIn('additionalAttempts',partial['rotationBetweenOpensV1'])
        self.assertNotIn('rotationBetweenOpensV1',observed)
        self.assertEqual(compare(off,arm('open-tie',True,opened=13,tick='410'))['state'],'windows-overlap-or-touch')
        self.assertEqual(compare(off,arm('open-regress',True,opened=15,tick='300'))['state'],'counter-conflict')
        for tag,change,state in [('more',dict(opened=16),'counts-differ'),
                ('delete',dict(deleted=1),'active-file-delete-between-opens'),
                ('flush',dict(flush=False),'source-open-unqualified'),
                ('writer',dict(foreign=True),'suffix-writer-unqualified')]:
            self.assertEqual(compare(arm('open-'+tag,**change))['state'],state)

    def test_pair_active_delete_boundaries_are_per_slot_not_maintenance_requests(self):
        names = ['virtual-gamepad.log', 'virtual-gamepad-samples.log', 'virtual-gamepad-frames.log']
        cap = (1 << 53) - 1
        def arm(tag, first, counts, clock='420'):
            detail = (ON_FIELDS if first else OFF_FIELDS) + b'logMaintenanceV1=1,1,1,0,1,0,0,0\\n'
            manifest = self.manifest('1' if first else '2', tick='240' if first else '400', detail=detail)
            operation = json.loads(manifest.decode('utf-8-sig').split('exportOperation=')[1].splitlines()[0])
            slots = []
            for name, (calls, accepted, count, at) in zip(names + ['gyro-motion-samples.log'],
                                                          counts + [(20, 18, 0, 0) if first else (23, 21, 1, 19)]):
                activity = dict(calls=calls, streamAcceptedLines=accepted,
                                scope='writer-instance-cumulative;before-flush;not-durability-or-retained-rows')
                if count is not None:
                    activity['activeFileDeletesV1'] = dict(count=count, acceptedAtLast=at,
                        scope='local-deleteCurrent-or-domainClear;active-file-only')
                slots.append(dict(file=name, failureObservations=0, counterSaturated=False, pendingRows=0,
                    streamOpen=False, streamGood=True, first=None, last=None, appendActivityV1=activity))
            receipt = dict(schemaVersion=1, evidenceScope='discovery-before-snapshot-not-packed-byte-proof',
                exportOperation=operation, files=[], bufferedNativeLogEvidence=dict(schemaVersion=1, writerPid=37,
                counterLimit=cap, evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
                snapshotAtomicAcrossSinks=False, fileWriteProof=False, sinks=slots, domainSnapshotTickMs=clock))
            return self.make_zip(tag, [(EXPORT_MANIFEST_NAME, manifest), ('log-export-availability.json', json.dumps(receipt))])

        on = arm('delete-start', True, [(20, 18, 1, 10)] * 3, '410')
        def compare(tag, counts, clock='420'):
            off = arm(tag, False, counts, clock)
            report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True)
            snapshots = report['retainedPairDeltaV1']['virtualRotationSnapshotsV1']
            rows = snapshots['members']
            self.assertEqual([r['member'] for r in rows], names)
            gyro = snapshots['gyroSampleActiveDeleteDeltaV1']
            if clock == '420':
                self.assertEqual((gyro['additionalActiveDeletes'], gyro['acceptedAfterLastDelete']), (1, 2))
            else:
                self.assertEqual(gyro, dict(state='snapshot-clock-unqualified'))
            return [r['activeDeleteDeltaV1'] for r in rows]
        ok = [(25, 22, 1, 10), (25, 22, 3, 21), (25, 22, 2, 18)]
        event, sample, frame = compare('delete-valid', ok)
        self.assertEqual(event, dict(state='reported', additionalActiveDeletes=0,
                                    additionalAppendCalls=5, additionalAcceptedLines=4))
        self.assertEqual((sample['additionalActiveDeletes'], sample['acceptedThroughLastDelete'],
                          sample['acceptedAfterLastDelete']), (2, 3, 1))
        self.assertEqual((frame['acceptedThroughLastDelete'], frame['acceptedAfterLastDelete']), (0, 4))
        for tag, values, expected in [
                ('changed', (25, 22, 1, 11), 'inconsistent-snapshots'),
                ('regressed', (25, 22, 0, 0), 'inconsistent-snapshots'),
                ('stale', (25, 22, 2, 17), 'inconsistent-snapshots'),
                ('calls', (22, 22, 2, 20), 'inconsistent-snapshots'),
                ('bad', (25, 22, 2, 23), 'deletes-invalid'),
                ('cap', (25, 22, cap, 20), 'counter-saturated'),
                ('old', (25, 22, None, 0), 'deletes-unreported')]:
            self.assertEqual(compare('delete-'+tag, [values]*3), [dict(state=expected)]*3)
        self.assertEqual(compare('delete-tied', ok, '410'), [dict(state='snapshot-clock-unqualified')]*3)

    def test_rotation_counter_difference_uses_export_order_and_declines_unqualified_slots(self):
        cap = 9007199254740991
        member = 'virtual-gamepad-samples.log'

        def make_arm(name, manifest, counts, capture_tick=None):
            entries = [(EXPORT_MANIFEST_NAME, manifest)]
            if counts is not None:
                operation = json.loads(next(line.split('=', 1)[1] for line in manifest.decode('utf-8-sig').splitlines()
                                            if line.startswith('exportOperation=')))
                slot = dict(file=member, failureObservations=0, counterSaturated=False, pendingRows=0,
                            streamOpen=False, streamGood=True, first=None, last=None,
                            rotationObservationsV1=dict(zip(('attempts', 'reopenedBelowLimit', 'reopenedAtOrAboveLimit'), counts)))
                receipt = dict(schemaVersion=1, evidenceScope='discovery-before-snapshot-not-packed-byte-proof',
                    exportOperation=operation, files=[], bufferedNativeLogEvidence=dict(schemaVersion=1, writerPid=37,
                    counterLimit=cap, evidenceScope='current-Native-owned-buffer-slots;not-file-write-or-whole-history-proof',
                    snapshotAtomicAcrossSinks=False, fileWriteProof=False, sinks=[slot]))
                if capture_tick is not None:
                    receipt['bufferedNativeLogEvidence']['domainSnapshotTickMs'] = capture_tick
                entries.append(('log-export-availability.json', json.dumps(receipt)))
            return self.make_zip(name, entries)

        on = make_arm('rotation-earlier-on', self.manifest(detail=ON_FIELDS), (3, 1, 1))
        for name, counts, state in (
            ('growth', (8, 4, 2), 'snapshot-difference-observed'),
            ('unchanged', (3, 1, 1), 'snapshot-difference-observed'),
            ('missing', None, 'counter-evidence-missing'),
            ('malformed', (1, 2, 0), 'counter-evidence-invalid'),
            ('saturated', (cap, 2, 1), 'counter-saturated'),
            ('regressed', (4, 2, 2), 'counter-regressed'),
            ('writer-restart', (8, 4, 2), 'different-reported-writers'),
            ('order-unknown', (8, 4, 2), 'reported-export-order-unqualified'),
        ):
            with self.subTest(name=name):
                kwargs = {'birth': '93'} if name == 'writer-restart' else {}
                off = make_arm('rotation-' + name, self.manifest('2', tick='200' if name == 'order-unknown' else '400',
                                                                **kwargs), counts)
                result = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True)
                delta = result['retainedPairDeltaV1']['virtualRotationSnapshotsV1']
                if name in ('writer-restart', 'order-unknown'):
                    self.assertEqual(delta['state'], state)
                    self.assertNotIn('members', delta)
                    continue
                self.assertEqual((delta['earlierLabel'], delta['laterLabel']), ('on', 'off'))
                row = next(m for m in delta['members'] if m['member'] == member)
                self.assertEqual(row['state'], state)
                self.assertEqual('difference' in row, name in ('growth', 'unchanged'))
                if name == 'growth':
                    self.assertEqual(row['difference'], dict(attempts=5, reopenedBelowLimit=3,
                                                            reopenedAtOrAboveLimit=1, unknownOutcomeAttempts=1))
                elif name == 'unchanged':
                    self.assertTrue(all(value == 0 for value in row['difference'].values()))

        on = make_arm('rotation-clock-on', self.manifest(detail=ON_FIELDS), (3, 1, 1), '410')
        for tick, clock_state, difference in (
            ('415', 'reported-increasing', True),
            (None, 'clock-not-reported-on-both-sides', True),
            ('399', 'unqualified-clock', False),
            (415, 'unqualified-clock', False),
            ('410', 'reported-not-increasing', False),
            ('409', 'reported-not-increasing', False),
        ):
            with self.subTest(capture_tick=tick):
                off = make_arm('rotation-clock-off-' + str(tick) + clock_state,
                               self.manifest('2', tick='400'), (8, 4, 2), tick)
                result = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True)
                delta = result['retainedPairDeltaV1']['virtualRotationSnapshotsV1']
                self.assertEqual(delta['captureClockV1']['state'], clock_state)
                self.assertEqual(delta['captureClockV1']['byLabel']['on'], dict(state='reported', tickMs='410'))
                row = next(m for m in delta['members'] if m['member'] == member)
                self.assertEqual(row['state'], 'snapshot-difference-observed' if difference else 'snapshot-clock-unqualified')
                self.assertEqual('difference' in row, difference)

    def test_pair_gyro_dedicated_and_mixed_events_keep_separate_origins(self):
        sample,event='gyro-motion-samples.log','gyro-motion.log'
        def line(label='gyro-status-second',**kw):
            row=dict(event=label,writerEnvelopeSchema=1,writerPid=37,
                     writerProcessCreation100ns='134409080606891189')
            return json.dumps(dict(row,**kw)).encode()+b'\n'
        old=line()
        before=self.make_zip('gyro-pair-before',[(EXPORT_MANIFEST_NAME,self.manifest(detail=ON_FIELDS)),
            (sample,old),(event,old),(event+'.previous',line('gyro-sleep'))])
        def read(tag,*entries):
            after=self.make_zip('gyro-pair-'+tag,[(EXPORT_MANIFEST_NAME,self.manifest('2',tick='400',detail=OFF_FIELDS)),
                *entries])
            return check_pair(self.package,self.receipt,after,before,include_retained_lanes=True)
        report=read('moved',(sample+'.1',old),(sample,line(writerPid=38)),
                    (event,old+line(ok=False)+line('input-host-xinput-plane')))
        delta=report['retainedPairDeltaV1']
        by_name={m['member']:m for m in delta['members']}
        self.assertEqual(by_name[sample]['state'],'exact-prefix-in-first-rotation')
        self.assertNotIn('deltaLines',by_name[sample])
        self.assertEqual(delta['virtualRotationSnapshotsV1']['gyroSampleSourceOpenV1']['state'],'no-exact-lf-suffix')
        groups=by_name[event]['gyroFrequencyV1']['groups']
        self.assertEqual({(g['kind'],g['nonGyroEventFamily']) for g in groups},
                         {('explicit-failure',None),('other-event','xinput-plane')})
        retained={m['member']:m for m in report['retainedLaneEvidenceV1']['off']['members']}
        self.assertEqual(retained[sample]['gyroFrequencyV1']['groups'][0]['reportedWriter'],'other-writer')
        self.assertEqual(retained[event]['gyroFrequencyV1']['fileRole'],'events-or-legacy-mixed')
        shared=report['retainedPairMemberComparisonV1']['sameContentAcrossMemberNames']
        self.assertEqual([(r['logFamily'],r['offMembers'],r['onMembers']) for r in shared],
                         [(sample,[sample+'.1'],[sample])])
        miss=line(sourceFamily='neptune-hid',sampleTickMs=399,neptuneSampleCurrent=False,processorReady=False,
                  neptuneSelectionV1='motion-unobserved',neptunePairGateV1='no-snapshot',
                  neptuneProcessorPathV1='no-snapshot')
        added=read('neptune',(sample,old+miss),(event,old))
        for field in (added['retainedPairDeltaV1'],added['retainedLaneEvidenceV1']['off']):
            item=next(m for m in field['members'] if m['member']==sample)
            group,=item['gyroFrequencyV1']['neptuneStatusV1']['groups']
            self.assertEqual(group['selectionState'],'no-current-sample')
            self.assertEqual(group['processorPaths'],{'no-snapshot':1})
            self.assertEqual(group['first']['line'],2)
        collision=read('alias',(sample.upper(),old))['retainedPairDeltaV1']
        self.assertEqual(next(m['state'] for m in collision['members'] if m['member']==sample),'ambiguous-member')
        self.assertEqual(collision['virtualRotationSnapshotsV1']['gyroSampleSourceOpenV1']['state'],'no-exact-lf-suffix')

    def test_frame_pair_delta_only_for_exact_bounded_prefix(self):
        name='virtual-gamepad-frames.log'
        def frame(tick,**changes):
            row=dict(event='input-host-frame-evidence',writerEnvelopeSchema=1,writerPid=37,
                     writerProcessCreation100ns='134409080606891189',diagnosticOnly=True,
                     diagnosticRecoveryReoffer=False,formatVersion=2,frameScopeSchema=1,
                     snapshotReason='periodic',observedTick=tick)
            row.update(changes)
            return json.dumps(row).encode()+b'\n'
        previous=frame(11,writerProcessCreation100ns='99')+frame(12)
        first=self.make_zip('frame-before',[(EXPORT_MANIFEST_NAME,self.manifest(detail=ON_FIELDS)),(name,previous)])
        def pair(label,volumes):
            later=self.make_zip('frame-'+label,[(EXPORT_MANIFEST_NAME,self.manifest('2',tick='400',detail=OFF_FIELDS)),*volumes])
            result=check_pair(self.package,self.receipt,later,first,include_retained_lanes=True)
            delta=result['retainedPairDeltaV1']
            self.assertEqual(delta['earlierLabel'],'on')
            return next(m for m in delta['members'] if m['member']==name)
        direct=pair('direct',[(name,previous+frame(13))])
        self.assertEqual((direct['state'],direct['deltaLines']),('exact-lf-prefix-delta',1))
        self.assertEqual(direct['virtualGamepadFrequencyV1'][0]['kind'],'periodic-sample')
        rotated=pair('rotation',[(name+'.1',previous+frame(13)),(name,frame(14))])
        self.assertEqual(rotated['state'],'exact-prefix-in-first-rotation')
        self.assertNotIn('deltaLines',rotated)
        self.assertEqual(rotated['rotatedSuffix']['deltaLines'],1)
        self.assertEqual(rotated['laterActive']['retainedLines'],1)
        overlap=rotated['samplePrefixOverlapV1']
        self.assertEqual((overlap['laterMember'],overlap['exportWriterRows'],overlap['otherWriterRows']),(name+'.1',1,1))
        self.assertEqual(pair('partial',[(name,previous+frame(13)[:-1])])['state'],'not-lf-bounded')
        self.assertEqual(pair('alias',[(name,previous),(name.upper(),previous)])['state'],'ambiguous-member')
        alias=pair('alias-history',[(name,frame(14)),(name+'.1',previous),(name.upper()+'.1',previous)])
        self.assertEqual(alias['rotationRecovery'],'ambiguous-member')

    def test_field_delta_uses_operation_order_not_gate_labels(self):
        name = 'virtual-gamepad-samples.log'
        old = b'{"event":"input-idle-window"}\n'
        new = b'{"event":"input-capture-ui-cost"}\n'
        cost_name = 'input-host-cost.log'
        window = b'{"writerPid":37,"writerBirthFileTime":"134409080606891189","windowMs":1000,"frames":5}\n'
        lifecycle = b'{"kind":"usbip-transport-lifecycle","usbipTransport":{"phase":"target-created"}}\n'
        first_gate = '2026-12-06T10:04:00.000 on settings-load pid=37'
        second_gate = '2026-12-06T10:03:00.000 off logs.domainSetEnabled pid=37'
        on = self.make_zip('earlier-on', [(EXPORT_MANIFEST_NAME, self.manifest(detail=ON_FIELDS + timeline(first_gate))),
                                          (name, old), (cost_name, window)])
        off = self.make_zip('later-off', [(EXPORT_MANIFEST_NAME, self.manifest('2', tick='400',
                                          detail=OFF_FIELDS + b'extra=1\n' + timeline(first_gate, second_gate))),
                                          (name, old + new), (cost_name, window + window + lifecycle)])
        report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True)
        delta = report['retainedPairDeltaV1']
        self.assertEqual((delta['state'], delta['earlierLabel'], delta['laterLabel']),
                         ('measured-selected-members', 'on', 'off'))
        gate = delta['gateTimelineDeltaV1']
        self.assertEqual(gate['state'], 'appended-observations')
        later_timeline = report['labeledHighOff']['exportGateTimelineV1']['observations']
        self.assertEqual(gate['appendedObservations'], [dict(later_timeline[1], observationKind='recorded-switch')])
        result = next(m for m in delta['members'] if m['member'] == name)
        self.assertEqual((result['state'], result['deltaLines'], result['deltaBytes']),
                         ('exact-lf-prefix-delta', 1, len(new)))
        cost = next(m for m in delta['members'] if m['member'] == cost_name)
        self.assertEqual((cost['state'], cost['deltaLines'], cost['deltaBytes']),
                         ('exact-lf-prefix-delta', 2, len(window + lifecycle)))
        self.assertEqual({(g['event'], g['reportedWriter'], g['stage']): g['bytes']
                          for g in cost['eventWriterVolumeV1']}, {
            ('host-cost-window', 'export-writer', None): len(window),
            ('usbip-transport-lifecycle', 'writer-unresolved', 'target-created'): len(lifecycle),
        })
        self.assertEqual(delta['later']['sha256'], report['labeledHighOff']['zipSha256'])
        other = self.make_zip('other-off', [(EXPORT_MANIFEST_NAME, self.manifest('2', birth='93', tick='400'))])
        self.assertEqual(check_pair(self.package, self.receipt, other, on, include_retained_lanes=True)
                         ['retainedPairDeltaV1']['state'], 'different-reported-writers')
        ambiguous = self.make_zip('same-tick-off', [(EXPORT_MANIFEST_NAME, self.manifest('2'))])
        self.assertEqual(check_pair(self.package, self.receipt, ambiguous, on, include_retained_lanes=True)
                         ['retainedPairDeltaV1']['state'], 'reported-export-order-unqualified')

    def test_pair_low_frequency_suffix_keeps_request_and_host_exit_independent(self):
        native, host = 'native-lifecycle.log', 'input-host-fatal.log'

        def row(**values):
            return json.dumps(values).encode() + b'\n'

        owner = dict(pid=37, writerProcessCreation100ns='134409080606891189')
        boundary = dict(event='input-host-cold-return', requestId=3, powerGeneration=7, **owner)
        start = row(event='domain-log-gate', enabled=False, virtual=False, **owner)
        deferred = row(stage='execution-deferred', gameInputVerified=False, **boundary)
        done = row(stage='execution-complete', gameInputVerified=False, **boundary)
        # Exceed generic event selection to verify the low-frequency contract survives the cap.
        chatter = b''.join(row(event=f'other-{n}') for n in range(130))
        exit_row = row(kind='orderly', reason='shutdown-ordered', t=123456, uptimeMs=5, **owner)
        history = b'\xef\xbb\xbf' + exit_row
        off = self.make_zip('off-low', [(EXPORT_MANIFEST_NAME, self.manifest()), (native, start), (host, history)])
        on = self.make_zip('on-low', [(EXPORT_MANIFEST_NAME, self.manifest('2', tick='400', detail=ON_FIELDS)),
                                      (native, start + chatter + deferred + done), (host, history + exit_row)])
        result = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True)
        members = {m['member']: m for m in result['retainedPairDeltaV1']['members']}
        source = members[native]
        selected = source['selectedNativeReceipts']
        self.assertEqual({r['stage'] for r in selected}, {'execution-deferred', 'execution-complete'})
        self.assertTrue(all(r['reportedWriter'] == 'export-writer' for r in selected))
        groups = source['coldReturnRequestVolumeV1']['groups']
        self.assertEqual({(r['requestId'], r['powerGeneration'], r['stage'], r['gameInputField']) for r in groups},
                         {(3, 7, stage, 'reported-false') for stage in ('execution-deferred', 'execution-complete')})
        receipt, = members[host]['eventWriterVolumeV1']
        self.assertEqual((receipt['reportedWriter'], receipt['event'], receipt['stage'], receipt['example']['line']),
                         ('writer-unresolved', 'reported-orderly', 'shutdown-ordered', 2))

    def test_pair_foreground_keeps_both_lanes_and_requires_valid_repeat_marker(self):
        low, detail = 'native-lifecycle.log', 'native-detail.log'

        def row(**fields):
            return json.dumps(fields).encode() + b'\n'

        prior = row(event='prior')
        wait = dict(event='native-foreground-isolation', phase='restore-wait',
                    reason='same-cycle-helper-still-live', refreshFailed=False, helperPending=True)
        marked = dict(wait, foregroundWaitRepeat=True)
        conflict = dict(marked, refreshFailed=True)
        off = self.make_zip('off-foreground', [(EXPORT_MANIFEST_NAME, self.manifest()),
                                              (low, prior), (detail, prior)])
        on = self.make_zip('on-foreground', [(EXPORT_MANIFEST_NAME, self.manifest('2', tick='400', detail=ON_FIELDS)),
                                            (low, prior + row(**wait)),
                                            (detail, prior + row(**marked) + row(**conflict))])
        report = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True)
        for members in (report['retainedPairDeltaV1']['members'], report['retainedLaneEvidenceV1']['on']['members']):
            by_name = {m['member']: m for m in members}
            self.assertEqual({r['stage'] for r in by_name[low]['selectedNativeReceipts']},
                             {'wait-without-valid-repeat-marker'})
            self.assertEqual({r['stage'] for r in by_name[detail]['selectedNativeReceipts']},
                             {'reported-repeat-wait', 'wait-without-valid-repeat-marker'})
            for name, count in ((low, 1), (detail, 2)):
                attempts = by_name[name]['foregroundRefreshAttemptVolumeV1']
                group, = attempts['groups']
                self.assertFalse(attempts['memberReadCoverageComplete'])
                self.assertEqual((group['retainedRows'], group['unqualifiedRows'],
                                  group['distinctReportedAttempts']), (count, count, 0))

    def test_foreground_local_window_keeps_wait_marker_writer_and_lane_separate(self):
        start, end = '2026-12-07T14:15:00.000', '2026-12-07T14:15:01.000'
        row = dict(event='native-foreground-isolation', phase='restore-wait',
                   reason='same-cycle-helper-still-live', refreshFailed=False, helperPending=True,
                   pid=37, writerProcessCreation100ns='134409080606891189', time=start)

        def encode(*rows):
            return b''.join((json.dumps(item) + '\n').encode() for item in rows)

        low, detail = 'native-lifecycle.log', 'native-detail.log.prev'
        repeat = dict(row, foregroundWaitRepeat=True)
        terminal = dict(row, phase='refresh-completed', reason='same-helper-terminal-receipt',
                        helperPending=False, helperExitCode=0, helperFailure='')
        field = self.make_zip('foreground-window', [(EXPORT_MANIFEST_NAME, self.manifest()),
            (low, encode(row, dict(row, time=end), dict(row, writerProcessCreation100ns=None))),
            (low + '.1', encode(repeat, terminal)),
            ('native-detail.log.1', encode(terminal, dict(terminal, foregroundWaitRepeat=True))),
            (detail, encode(repeat, dict(repeat, refreshFailed=True, time='bad')))])
        receipt_file = self.directory / 'foreground-delivery.json'
        receipt_file.write_text(json.dumps(self.receipt), encoding='utf-8')
        command = [*FIELD_CLI,
                   '--package', str(self.package), '--receipt', str(receipt_file), '--high-off', str(field),
                   '--win5-single', '--foreground-local-window', start, end]
        refused = self.run_cli(command, capture_output=True, text=True)
        self.assertEqual(refused.returncode, 2)
        run = self.run_cli(command + ['--retained-lane-evidence'], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        report = json.loads(run.stdout)
        by_name = {m['member']: m for m in report['retainedLaneEvidenceV1']['members']}
        resident, detailed = (by_name[name]['foregroundLocalWindowV1'] for name in (low, detail))
        self.assertEqual((resident['lane'], detailed['lane']), ('resident', 'detail'))
        self.assertEqual({g['timeState']: g['example']['line'] for g in resident['groups']}, {
            'in-window': 1, 'at-or-after-window': 2, 'unresolved-writer-possible-window': 3})
        self.assertEqual({g['timeState']: g['stage'] for g in detailed['groups']}, {
            'in-window': 'reported-repeat-wait', 'local-time-unqualified': 'wait-without-valid-repeat-marker'})
        self.assertTrue(all(g['lanePlacementWarning'] is None for g in resident['groups'] + detailed['groups']))
        for name, expected in ((low + '.1', {'reported-repeat-wait': 'repeat-wait-in-resident',
                                              'reported-zero-exit': None}),
                               ('native-detail.log.1', {'reported-zero-exit': 'reported-helper-terminal-in-detail',
                                                       'unverified-terminal': None})):
            groups = by_name[name]['foregroundLocalWindowV1']['groups']
            self.assertEqual({g['stage']: g['lanePlacementWarning'] for g in groups}, expected)
            self.assertTrue(all(g['timeState'] == 'in-window' and g['reportedWriter'] == 'export-writer' for g in groups))
        first = next(g['example'] for g in detailed['groups'] if g['timeState'] == 'in-window')
        self.assertEqual(verify_line(field, first['archiveSha256'], detail, 0, first['line'], first['byteOffset'],
                                    first['byteLength'], first['rawLineSha256'])['state'], 'verified-line-bytes')
        self.assertEqual(by_name['native-detail.log.previous']['state'], 'missing-member')

    def test_timeline_clock_aligns_retained_switches_across_rotation(self):
        def archive(tag, trim, ticks, snapshot=410, birth='93', old=False, source='fixture'):
            rows = ['2026-12-06T10:04:00.000 %s %s pid=37' %
                    ('on' if (trim + i) % 2 else 'off', source) for i in range(len(ticks))]
            clock = 'virtualGateTicksV1=' + ','.join(map(str, [trim, snapshot, *ticks])) + '\n'
            detail = (ON_FIELDS if rows[-1].split()[1] == 'on' else OFF_FIELDS) + timeline(*rows)
            raw = self.manifest('1' if old else '2', birth=birth, tick='240' if old else '400',
                                detail=detail + clock.encode('ascii'))
            return self.make_zip(tag, [(EXPORT_MANIFEST_NAME, raw)])
        before = archive('before', 0, [210]*64, snapshot=250, old=True)
        after = archive('after', 1, [210]*63+[250])
        result = check_pair(self.package, self.receipt, after, before, include_retained_lanes=True)
        delta = result['retainedPairDeltaV1']['gateTimelineDeltaV1']
        self.assertEqual((delta['retiredObservations'], delta['sharedObservations']), (1, 63))
        self.assertEqual([(r['value'], r['observedTickMs']) for r in delta['appendedObservations']],
                         [('off', 250)])
        initial = log_identity(before, self.native)
        for expected, path in [
                ('same-retained-observations', archive('unchanged', 0, [210]*64)),
                ('timeline-clock-unqualified', archive('foreign', 1, [210]*63+[260], birth='94')),
                ('timeline-overlap-conflict', archive('source', 1, [210]*63+[260], source='other')),
                ('timeline-overlap-conflict', archive('ticks', 1, [209]+[210]*62+[260])),
                ('timeline-snapshot-order-conflict', archive('early', 1, [210]*63+[249])),
                ('timeline-no-retained-overlap', archive('gap', 65, [310]*64))]:
            with self.subTest(state=expected):
                actual = retained_gate_timeline_delta(initial, log_identity(path, self.native))
                self.assertEqual(actual['state'], expected)
                self.assertFalse(actual.get('appendedObservations'))

    def test_timeline_delta_keeps_initial_unchanged_and_unqualified_cases_separate(self):
        a = '2026-12-06T10:04:00.000 off settings-load pid=37'
        b = '2026-12-06T10:05:00.000 on logs.domainSetEnabled pid=37'
        empty = ('(no transition observed in this process)',)

        def view(rows):
            text = ['processId=37', *timeline(*rows).decode().splitlines()] if rows else ['processId=37']
            return dict(exportGateTimelineV1=export_gate_timeline(text, 'unverified'))

        for before, after, expected in [(empty, (a, b), 'appended-observations'),
                                         ((a,), (a,), 'same-retained-observations'),
                                         ((a,), (b,), 'timeline-not-an-established-prefix'),
                                         ((a,), (a, b) * 32, 'timeline-at-retention-limit'),
                                         ((a,), (), 'timeline-unqualified')]:
            with self.subTest(state=expected):
                result = retained_gate_timeline_delta(view(before), view(after))
                self.assertEqual(result['state'], expected)
                if expected == 'appended-observations':
                    self.assertEqual([row['observationKind'] for row in result['appendedObservations']],
                                     ['initial-observation', 'recorded-switch'])
                elif expected == 'same-retained-observations':
                    self.assertEqual(result['appendedObservations'], [])
                else:
                    self.assertNotIn('appendedObservations', result)

    def test_distinct_exports_and_exact_manifest_bytes(self):
        first = self.make_zip('off', [(EXPORT_MANIFEST_NAME, self.manifest())])
        second = self.make_zip('on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS))])
        report = check_pair(self.package, self.receipt, first, second)
        self.assertEqual(report['state'], 'candidate-pair')
        self.assertEqual(report['schemaVersion'], 3)
        self.assertEqual(report['labeledHighOff']['manifestSha256'], hashlib.sha256(self.manifest()).hexdigest())
        self.assertEqual(report['labeledHighOn']['exportOperationId'], '37-240-2')
        self.assertEqual(report['labeledHighOn']['writerProcessCreation100ns'], '134409080606891189')
        self.assertEqual(report['labeledHighOn']['exportVirtualDetail'], {
            'state': 'on', 'fields': {'detailedLogging': [{'line': 4, 'value': 'on'}],
                                      'domainLogsVirtual': [{'line': 5, 'value': 'on'}]},
        })
        reversed_report = check_pair(self.package, self.receipt, second, first)
        self.assertEqual(reversed_report['state'], 'not-admitted')
        for key in ('labeledHighOff', 'labeledHighOn'):
            self.assertEqual(reversed_report[key]['exportVirtualDetailLabelCheck'], 'opposes-label')

    def test_duplicate_bytes_and_repacked_same_operation(self):
        first = self.make_zip('off', [(EXPORT_MANIFEST_NAME, self.manifest())])
        repacked = self.make_zip('repack', [(EXPORT_MANIFEST_NAME, self.manifest(detail=ON_FIELDS)),
                                            ('extra.log', b'another file')])
        for other, same_bytes in [(first, True), (repacked, False)]:
            report = check_pair(self.package, self.receipt, first, other)
            self.assertEqual(report['state'], 'not-admitted')
            self.assertEqual(report['sameZipBytes'], same_bytes)
            self.assertTrue(report['sameReportedExportOperation'])
        self.assertEqual(report['labeledHighOn']['exportVirtualDetailLabelCheck'], 'matches-label')

    def test_fan_timeout_evidence_is_visible_below_top_five_and_separated_by_member(self):
        def row(event, **details):
            return json.dumps(dict(eventName=event, details=details)).encode() + b'\n'

        fault = 'fan-host-fault.log'
        runtime = 'yeman-fan-host-runtime.log'
        rotation = 'yeman-fan-host-runtime.3.log'
        timeout = row('hc-operation.timeout', operation='close', timeoutSeconds=15)
        other = b''.join(row(f'busy.{i}', payload='x' * 1024) for i in range(130))
        late = row('hc.timeout-returned-retired')
        path = self.make_zip('fan-timeout', [(fault, other + timeout + late),
                                            (runtime, timeout), (rotation, timeout +
                                             row('hc-operation.return', operation='close', timedOut=True) +
                                             row('api.request-failure', code='HC_OPERATION_TIMEOUT'))])
        report = retained_lane_evidence(path, hashlib.sha256(path.read_bytes()).hexdigest())
        members = {member['member']: member for member in report['members']}
        self.assertNotIn('hc-operation.timeout', [row['event'] for row in members[fault]['largestRetainedFaultLedgerEvents']])
        for name, role, expected in ((fault, 'fault-ledger', 2), (runtime, 'runtime', 1), (rotation, 'runtime', 3)):
            evidence = members[name]['fanTimeoutEvidenceVolumeV1']
            self.assertEqual(evidence['memberRole'], role)
            self.assertEqual(len(evidence['groups']), expected)
            starts = [g for g in evidence['groups'] if g['outcome'] == 'started-call-budget-exceeded']
            start, = starts
            self.assertEqual((start['operation'], start['rows'], start['example']['member']), ('close', 1, name))
        self.assertEqual({g['outcome'] for g in members[rotation]['fanTimeoutEvidenceVolumeV1']['groups']},
                         {'started-call-budget-exceeded', 'return-reports-timeout', 'api-error-not-start-evidence'})

    def test_fan_export_readings_are_advisory_and_keep_ambiguous_values(self):
        off = self.make_zip('off', [(EXPORT_MANIFEST_NAME, self.manifest(detail=OFF_FIELDS + b'fanDiagnosticEnabled=0\n'))])
        for i, (fields, state, comparison) in enumerate((
                (b'', 'not-reported', 'unverified'),
                (b'fanDiagnosticEnabled=1\n', 'on', 'agrees'),
                (b'fanDiagnosticEnabled=0\n', 'off', 'disagrees'),
                (b'fanDiagnosticEnabled=true\n', 'invalid', 'unverified'),
                (b'fanDiagnosticEnabled=1\nfanDiagnosticEnabled=1\n', 'ambiguous', 'unverified'))):
            with self.subTest(state=state):
                on = self.make_zip(f'on-{i}', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS + fields))])
                report = check_pair(self.package, self.receipt, off, on)
                self.assertEqual(report['state'], 'candidate-pair')
                readings = report['fanExportReadingsV1']
                self.assertEqual(readings['off']['state'], 'off')
                self.assertEqual(readings['off']['observations'], [{'line': 6, 'value': 'off'}])
                self.assertEqual((readings['on']['state'], readings['on']['virtualExportComparison']), (state, comparison))

    def test_fan_host_flag_comparison_does_not_override_export_admission(self):
        off = self.make_zip('off', [(EXPORT_MANIFEST_NAME, self.manifest(detail=OFF_FIELDS +
                             b'fanDiagnosticEnabled=0\nfanHostLoggingFlagV1=legacy-one\n'))])
        for i, (flag, state, comparison) in enumerate((
                (b'', 'not-reported', 'unverified'), (b'enabled-token\n', 'enabled-token', 'agrees'),
                (b'empty\n', 'empty', 'disagrees'), (b'missing\n', 'missing', 'disagrees'),
                (b'unreadable\n', 'unreadable', 'unverified'), (b'arbitrary\n', 'invalid', 'unverified'),
                (b'enabled-token\nfanHostLoggingFlagV1=enabled-token\n', 'ambiguous', 'unverified'))):
            with self.subTest(state=state):
                fields = ON_FIELDS + b'fanDiagnosticEnabled=1\n' + (b'fanHostLoggingFlagV1=' + flag if flag else b'')
                on = self.make_zip(f'on-{i}', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=fields))])
                report = check_pair(self.package, self.receipt, off, on)
                self.assertEqual(report['state'], 'candidate-pair')
                readings = report['fanHostFlagExportReadingsV1']
                self.assertEqual(readings['off']['nativeExportComparison'], 'disagrees')
                self.assertEqual((readings['on']['state'], readings['on']['nativeExportComparison']), (state, comparison))

    def test_fan_payload_compares_packaged_bytes_and_export_disk_identity_separately(self):
        pins = {}
        with zipfile.ZipFile(self.package, 'a') as archive:
            for _, key, filename in FAN_PAYLOAD_IDENTITY:
                raw = filename.encode()
                archive.writestr('PowerControl\\fan-host-v2\\' + filename, raw)
                pins[key] = hashlib.sha256(raw).hexdigest()
        receipt = dict(self.receipt, zipSha256=hashlib.sha256(self.package.read_bytes()).hexdigest(), **pins)
        off_fields = b''.join(f'{stem}Present=1\n{stem}Sha256={pins[key].upper()}\n'.encode()
                              for stem, key, _ in FAN_PAYLOAD_IDENTITY)
        on_fields = (b'hostDllPresent=1\nhostDllSha256=' + b'a' * 64 + b'\n'
                     b'fanBackendDllPresent=0\nfanBackendDllSha256=missing\n'
                     b'hostPayloadManifestPresent=1\nhostPayloadManifestPresent=1\n')
        off = self.make_zip('off', [(EXPORT_MANIFEST_NAME, self.manifest(detail=OFF_FIELDS + off_fields))])
        on = self.make_zip('on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS + on_fields))])
        report = check_pair(self.package, receipt, off, on)
        self.assertEqual(report['state'], 'candidate-pair')
        pair = report['fanPayloadDiskComparisonV1']
        self.assertEqual({m['state'] for m in pair['off'].values()}, {'matches'})
        self.assertEqual(pair['off']['YeManFanHost.dll']['observed']['digestLines'], [7])
        self.assertEqual([m['state'] for m in pair['on'].values()], ['mismatch', 'reported-missing', 'unverified'])
        self.assertEqual(pair['on']['YeManFanHost.payload.json']['observed']['state'], 'ambiguous')
        with self.assertRaisesRegex(ValueError, 'Fan member does not match receipt'):
            package_identity(self.package, dict(receipt, fanHostSha256='0' * 64))

    def test_fan_payload_rejects_unavailable_package_pins_but_legacy_receipt_is_optional(self):
        package_identity(self.package, self.receipt)
        with self.assertRaisesRegex(ValueError, 'invalid package Fan digest'):
            package_identity(self.package, dict(self.receipt, fanHostSha256=None))
        with self.assertRaisesRegex(ValueError, 'Fan member missing, ambiguous or over budget'):
            package_identity(self.package, dict(self.receipt, fanHostSha256='0' * 64))
        off = self.make_zip('off', [(EXPORT_MANIFEST_NAME, self.manifest(detail=OFF_FIELDS +
                             b'hostDllPresent=0\nhostDllSha256=' + b'a' * 64 + b'\nfanBackendDllPresent=1\n'))])
        on = self.make_zip('on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS))])
        pair = check_pair(self.package, self.receipt, off, on)['fanPayloadDiskComparisonV1']
        self.assertEqual([m['state'] for m in pair['off'].values()], ['package-pin-not-provided'] * 3)
        self.assertEqual([m['observed']['state'] for m in pair['off'].values()],
                         ['invalid-or-conflicting', 'incomplete', 'not-reported'])

    def test_retained_lanes_are_hash_bound_and_keep_missing_and_misrouted_rows(self):
        def row(event, **fields):
            return json.dumps(dict(event=event, writerEnvelopeSchema=1, writerPid=37, pid=37,
                                   writerProcessCreation100ns='134409080606891189', **fields)).encode() + b'\n'

        off = self.make_zip('off', [(EXPORT_MANIFEST_NAME, self.manifest()),
                                    ('virtual-gamepad.log', row('input-idle-window') +
                                     row('input-idle-window', ok=False)),
                                    ('virtual-gamepad.log.1', row('input-capture-ui-cost')),
                                    ('input-host-fatal.log', b'{"kind":"fatal","reason":"read-failed","pid":37,"t":1,"uptimeMs":1}\n'),
                                    ('native-lifecycle.log', row('domain-log-gate'))])
        on = self.make_zip('on', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS)),
                                  ('input-host-cost.log', b'{"writerPid":99,"windowMs":1000,"frames":0}\nbad\n'),
                                  ('yeman-fan-host-runtime.log',
                                   b'{"eventName":"oem.power-boundary-sample","details":{"state":"entered"}}\n'),
                                  ('yeman-fan-host-runtime.326.log',
                                   b'{"eventName":"oem.power-boundary-sample","details":{"state":"scope-ended"}}\n'),
                                  ('virtual-gamepad-samples.log.1', row('input-idle-window') +
                                   row('input-idle-window', ok=False))])
        pair = check_pair(self.package, self.receipt, off, on, include_retained_lanes=True)
        self.assertEqual(pair['state'], 'candidate-pair')
        lanes = pair['retainedLaneEvidenceV1']
        for label, expected in (('off', 'labeledHighOff'), ('on', 'labeledHighOn')):
            self.assertEqual(lanes[label]['zipSha256'], pair[expected]['zipSha256'])
        off_members, on_members = ({m['member']: m for m in lanes[label]['members']} for label in ('off', 'on'))
        self.assertEqual(off_members['virtual-gamepad-samples.log']['state'], 'missing-member')
        for name, event in (('virtual-gamepad.log', 'input-idle-window'),
                            ('virtual-gamepad.log.1', 'input-capture-ui-cost')):
            periodic, = off_members[name]['retainedPeriodicInEventLaneV1']
            self.assertEqual((periodic['event'], periodic['reportedWriter'], periodic['rows']),
                             (event, 'export-writer', 1))
            self.assertEqual((periodic['example']['member'], periodic['example']['line']), (name, 1))
        self.assertEqual(off_members['yeman-fan-host-runtime.log']['state'], 'missing-member')
        self.assertEqual(off_members['input-host-cost.log']['state'], 'missing-member')
        exit_group, = off_members['input-host-fatal.log']['inputHostExitReceiptVolumeV1']
        self.assertEqual((exit_group['event'], exit_group['stage']), ('reported-fatal', 'read-failed'))
        cost = on_members['input-host-cost.log']
        self.assertEqual([v['event'] for v in cost['inputHostCostEventsV1']], ['host-cost-window'])
        self.assertEqual(cost['otherInputHostCostRowsV1'], {'rows': 1, 'bytes': 4})
        fan, = on_members['yeman-fan-host-runtime.log']['fanPowerBoundaryVolumeV1']
        self.assertEqual((fan['route'], fan['phase'], fan['example']['line']), ('gated-sample', 'entered', 1))
        fan_rotated, = on_members['yeman-fan-host-runtime.326.log']['fanPowerBoundaryVolumeV1']
        self.assertEqual((fan_rotated['route'], fan_rotated['phase']), ('gated-sample', 'scope-ended'))
        self.assertEqual(lanes['on']['fanRuntimeRotationSelectionV1']['selectedNames'],
                         ['yeman-fan-host-runtime.326.log'])
        low, = off_members['native-lifecycle.log']['selectedNativeReceipts']
        self.assertEqual((low['event'], low['reportedWriter'], low['example']['line']), ('domain-log-gate', 'export-writer', 1))
        samples = on_members['virtual-gamepad-samples.log.1']
        self.assertEqual({v['kind']: v['rows'] for v in samples['virtualGamepadFrequencyV1']},
                         {'periodic-sample': 1, 'explicit-failure': 1})
        self.assertEqual(samples['virtualWriterEnvelopeRowsByStateV1'], {'reported-pid-and-birth': 2})
        wrong, = samples['virtualSampleWrongLaneV1']
        self.assertEqual((wrong['event'], wrong['example']['line']), ('input-idle-window', 2))
        reversed_pair = check_pair(self.package, self.receipt, on, off, include_retained_lanes=True)
        self.assertNotIn('retainedLaneEvidenceV1', reversed_pair)
        with self.assertRaisesRegex(ValueError, 'field ZIP changed'):
            retained_lane_evidence(on, pair['labeledHighOff']['zipSha256'])

    def test_unverified_export_switch_does_not_admit_pair(self):
        first = self.make_zip('off', [(EXPORT_MANIFEST_NAME, self.manifest())])
        cases = [
            (b'', 'incomplete'),
            (b'detailedLogging=on\n', 'incomplete'),
            (b'domainLogsVirtual=1\n', 'incomplete'),
            (ON_FIELDS + b'domainLogsVirtual=1\n', 'ambiguous'),
            (ON_FIELDS + b'detailedLogging=off\n', 'ambiguous'),
            (b'detailedLogging=on\ndomainLogsVirtual=0\n', 'conflicting'),
            (b'detailedLogging=ON\ndomainLogsVirtual=1\n', 'invalid'),
            (b'detailedLogging=on\ndomainLogsVirtual\n', 'invalid'),
            (b'detailedLogging=on\ndomainLogsVirtual=01\n', 'invalid'),
        ]
        for index, (fields, expected) in enumerate(cases):
            with self.subTest(fields=fields):
                second = self.make_zip(str(index), [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=fields))])
                report = check_pair(self.package, self.receipt, first, second)
                row = report['labeledHighOn']
                self.assertEqual(report['state'], 'not-admitted')
                self.assertEqual(row['state'], 'matching-export-time-disk-exe')
                self.assertEqual(row['exportVirtualDetail']['state'], expected)
                self.assertEqual(row['exportVirtualDetailLabelCheck'], 'unverified')

    def test_reported_model_conflict_blocks_otherwise_matching_pair(self):
        machine = dict(manufacturer='GPD', board='G1618-05', systemProduct='G1618-05', deviceClass='GPDWin5', resolved=True)

        def payload(value):
            return json.dumps(dict(schemaVersion=2, machineIdentitySource='existing-native-startup-cache',
                                   machine=value)).encode()

        first = self.make_zip('model-off', [(EXPORT_MANIFEST_NAME, self.manifest()), (MODEL_MEMBER, payload(machine))])
        cases = [(payload(dict(machine, manufacturer=' gpd ')), 'reported-model-agrees', [], 'candidate-pair'),
                 (payload(dict(machine, board='G1618-04', deviceClass='GPDWin4')),
                  'reported-model-conflict', ['board', 'deviceClass'], 'not-admitted'),
                 (payload(dict(machine, resolved=False)), 'not-comparable', [], 'candidate-pair'),
                 (b'{"schemaVersion":2,"schemaVersion":2}', 'not-comparable', [], 'candidate-pair')]
        for index, (body, state, differences, admission) in enumerate(cases):
            with self.subTest(state=state, index=index):
                second = self.make_zip(f'model-on-{index}', [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS)),
                                                            (MODEL_MEMBER, body)])
                report = check_pair(self.package, self.receipt, first, second, include_retained_lanes=True)
                self.assertEqual(report['state'], admission)
                self.assertEqual(report['reportedModelComparisonV1']['state'], state)
                self.assertEqual(report['reportedModelComparisonV1']['differingFields'], differences)
                self.assertEqual('retainedLaneEvidenceV1' in report, admission == 'candidate-pair')
                self.assertEqual(report['labeledHighOff']['exportModelV1']['sha256'], hashlib.sha256(payload(machine)).hexdigest())

    def test_field_identity_does_not_admit_a_changed_archive(self):
        path = self.make_zip('changing-export-identity', [(EXPORT_MANIFEST_NAME, self.manifest())])
        original = path.stat()
        stable = log_identity(path, self.native)
        self.assertEqual(stable['state'], 'matching-export-time-disk-exe')

        class ChangeAfterInspection(zipfile.ZipFile):
            def __exit__(self, *args):
                super().__exit__(*args)
                with path.open('r+b') as stream:
                    stream.seek(-1, os.SEEK_END)
                    last = stream.read(1)
                    stream.seek(-1, os.SEEK_END)
                    stream.write(bytes([last[0] ^ 1]))
                os.utime(path, ns=(original.st_atime_ns, original.st_mtime_ns))

        with patch.object(zipfile, 'ZipFile', ChangeAfterInspection):
            changed = log_identity(path, self.native)
        self.assertEqual((path.stat().st_size, path.stat().st_mtime_ns), (original.st_size, original.st_mtime_ns))
        self.assertEqual(changed['state'], 'archive-changed-during-identity')
        self.assertNotIn('writerPid', changed)
        self.assertNotIn('manifestSha256', changed)
        self.assertNotIn('reportedNativeSha256', changed)
        self.assertNotIn('runningNativeBuildV1', changed)

    def test_unreadable_archive_only_classifies_verified_bounded_zero_bytes(self):
        path = self.make_zip('archive-byte-evidence', [])
        for raw, state in ((b'', 'empty-file'), (bytes(389120), 'nonempty-all-zero-file'),
                           (bytes(4095) + b'X', None), (bytes(1024 * 1024 + 1), None)):
            with self.subTest(size=len(raw), state=state):
                path.write_bytes(raw)
                result = log_identity(path, self.native)
                self.assertEqual(result['state'], 'unreadable')
                self.assertEqual(result['zipSha256'], hashlib.sha256(raw).hexdigest())
                if state is None:
                    self.assertNotIn('archiveByteEvidenceV1', result)
                else:
                    self.assertEqual(result['archiveByteEvidenceV1'], dict(state=state, bytes=len(raw),
                        nextCheck='return-readable-original-export', highFrequency='keep-off',
                        provesExportFailureCause=False))
                self.assertNotIn('writerPid', result)

    def test_manifest_single_read_keeps_index_and_member_guards(self):
        from route_log_field_returns import classify_manifest
        from ai_log_reader import _reader_manifest_export_operation
        raw=self.manifest()
        path=self.make_zip('single-read',[(EXPORT_MANIFEST_NAME,raw)])
        original=zipfile.ZipFile.read
        for route in (lambda:classify_manifest(path,marker_targets={}),lambda:log_identity(path,self.native)):
            calls=[]
            def traced(z,item,*args,**kw):
                calls.append(getattr(item,'filename',item))
                return original(z,item,*args,**kw)
            with patch.object(zipfile.ZipFile,'read',traced):
                result=route()
            self.assertEqual(result['manifestSha256'],hashlib.sha256(raw).hexdigest())
            self.assertEqual(calls.count(EXPORT_MANIFEST_NAME),1)
            with patch.object(zipfile.ZipFile,'read',return_value=raw[:-1]):
                self.assertEqual(route()['state'],'unreadable')
        with zipfile.ZipFile(path) as z:
            for index,expected in ((None,'manifest-index-entry-missing'),
                                   (dict(bytes=len(raw),sha256='0'*64),'manifest-index-mismatch'),
                                   (dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest()),'manifest-operation-selected')):
                self.assertEqual(_reader_manifest_export_operation(z,index,require_index_entry=True)[0],expected)
        # ZipInfo.filename can truncate a noncanonical directory entry.
        name=EXPORT_MANIFEST_NAME.encode()
        alias=self.make_zip('truncated-name',[(EXPORT_MANIFEST_NAME+'!',raw)])
        alias.write_bytes(alias.read_bytes().replace(name+b'!',name+b'\x00'))
        self.assertEqual(classify_manifest(alias,marker_targets={})['state'],'manifest-ambiguous')
        self.assertEqual(log_identity(alias,self.native)['state'],'manifest-ambiguous')

    def test_invalid_ambiguous_and_unqualified_manifest(self):
        raw = self.manifest()
        cases = [
            ([('nested/' + EXPORT_MANIFEST_NAME, raw)], 'manifest-missing'),
            ([(EXPORT_MANIFEST_NAME, raw)] * 2, 'manifest-ambiguous'),
            ([(EXPORT_MANIFEST_NAME,raw),(EXPORT_MANIFEST_NAME.upper(),raw)], 'manifest-ambiguous'),
            ([(EXPORT_MANIFEST_NAME, b'\xff')], 'unreadable'),
            ([(EXPORT_MANIFEST_NAME, b'processId=37')], 'native-digest-unreported'),
            ([(EXPORT_MANIFEST_NAME, raw + b'nativeSha256=bogus')], 'native-digest-invalid-or-ambiguous'),
            ([(EXPORT_MANIFEST_NAME, raw.replace(self.native.upper().encode(), b'0' * 64))], 'native-digest-mismatch'),
            ([(EXPORT_MANIFEST_NAME, self.manifest(birth=None))], 'matching-digest-writer-unqualified'),
            ([(EXPORT_MANIFEST_NAME, raw.replace(b'processId=37', b'processId=38'))], 'matching-digest-writer-unqualified'),
        ]
        for index, (entries, state) in enumerate(cases):
            path = self.make_zip(str(index), entries)
            with self.subTest(state=state):
                self.assertEqual(log_identity(path, self.native)['state'], state)

    def test_timeline_preserves_recorded_order_and_rejects_contradictions(self):
        off = '2026-12-05T10:00:00.001 off settings-load pid=37'
        on = '2026-12-05T09:59:00.123 on logs.domainSetEnabled pid=37'
        first = self.make_zip('off', [(EXPORT_MANIFEST_NAME, self.manifest(detail=OFF_FIELDS + timeline(off)))])
        cases = [
            (timeline(off, on), 'reported', 'agrees', True),
            (timeline(on, off), 'reported', 'disagrees', False),
            (timeline(on.replace('pid=37', 'pid=38')), 'process-id-mismatch', None, False),
            (timeline(on.replace('12-05', '02-30')), 'invalid-row-time', None, False),
            (timeline(on, on), 'repeated-state', None, False),
            (timeline(on) + timeline(on), 'invalid-section', None, False),
            (timeline(on).replace(GATE_END.encode(), b''), 'invalid-section', None, False),
            (timeline(on).replace(GATE_FOOTER[0].encode(), b''), 'invalid-footer', None, False),
            (timeline('(no transition observed in this process)'), 'no-observation', None, True),
            (timeline(*(off, on) * 32), 'reported', 'agrees', True),
            (timeline(*(off, on) * 32, off), 'invalid-row-count', None, False),
        ]
        for index, (raw, state, comparison, admitted) in enumerate(cases):
            with self.subTest(index=index, state=state):
                second = self.make_zip(str(index), [(EXPORT_MANIFEST_NAME, self.manifest('2', detail=ON_FIELDS + raw))])
                report = check_pair(self.package, self.receipt, first, second)
                self.assertEqual(report['state'], 'candidate-pair' if admitted else 'not-admitted')
                self.assertEqual(report['timelineCompatibleWithAdmission'], admitted)
                parsed = report['labeledHighOn']['exportGateTimelineV1']
                self.assertEqual(parsed['state'], state)
                self.assertEqual(parsed.get('exportSettingsComparison'), comparison)
                if index == 0:
                    self.assertEqual(parsed['observations'], [
                        dict(line=7, timeLocal='2026-12-05T10:00:00.001', value='off', source='settings-load'),
                        dict(line=8, timeLocal='2026-12-05T09:59:00.123', value='on', source='logs.domainSetEnabled'),
                    ])
                if index == 9:
                    self.assertTrue(parsed['historyAtLimit'])

    def test_delivered_zip_drift_withholds_native_markers(self):
        marker = 'overlay-edge'
        exe = b'fixture-exe\0overlay-edge\0'
        path = self.make_zip('mutable-delivery', [('YeManCC/YeManCC.exe', exe)])
        receipt = dict(zipSha256=hashlib.sha256(path.read_bytes()).hexdigest(), nativeSha256=hashlib.sha256(exe).hexdigest())
        original = path.stat()

        class ChangeAfterInspection(zipfile.ZipFile):
            def __exit__(self, *args):
                super().__exit__(*args)
                with path.open('r+b') as stream:
                    stream.seek(-1, os.SEEK_END)
                    last = stream.read(1)
                    stream.seek(-1, os.SEEK_END)
                    stream.write(bytes([last[0] ^ 1]))
                os.utime(path, ns=(original.st_atime_ns, original.st_mtime_ns))

        assets={}
        markers = {marker: False}
        with patch.object(zipfile, 'ZipFile', ChangeAfterInspection):
            with self.assertRaisesRegex(ValueError, 'ZIP changed during inspection'):
                package_identity(path, receipt, native_markers=markers,renderer_gate=assets)
        self.assertEqual(assets,{})
        self.assertEqual(markers, {marker: False})
        self.assertEqual((path.stat().st_size, path.stat().st_mtime_ns), (original.st_size, original.st_mtime_ns))

    def test_renderer_gate_probes_are_separate_and_package_bound(self):
        settings='YeManCC/assets/SettingsView-h1.js'
        main='YeManCC/assets/main-x_9.js'
        data=b'diagnostic-log-entry diagnostic-log-no-permit logs.domainSetEnabled powerRejected retried replyUnknown'
        diag=b'rendererGateStagesV1 powerRejected noPermit retried replyUnknown'
        exe=b'rendererGateStagesV1'
        def probe(tag,files,valid=True):
            path=self.make_zip('renderer-'+tag,[('YeManCC/YeManCC.exe',exe),*files])
            receipt=dict(zipSha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                         nativeSha256=hashlib.sha256(exe).hexdigest() if valid else '0'*64)
            if valid:
                package_identity(path,receipt,renderer_gate=assets)
            else:
                with self.assertRaisesRegex(ValueError,'EXE does not match'):
                    package_identity(path,receipt,renderer_gate=assets)
        assets={}
        probe('invalid',[(settings,data),(main,diag)],False)
        self.assertEqual(assets,{})
        probe('legacy',[(settings,data),(main,diag)])
        self.assertTrue(assets['settings']['present']['retried'])
        self.assertFalse(assets['settings']['present']['settings-save-unconfirmed'])
        self.assertFalse(assets['diagnostics']['present']['rendererGateRecoveryV1'])
        self.assertFalse(assets['settings']['present']['diagnostic-log-manual-read'])
        data+=b' diagnostic-log-manual-read settings-save-unconfirmed runtimeApplied rendererFanGateV1 invalid-reply post-failed invoke-error revision-not-newer rejected-again'
        diag+=b' rendererGateRecoveryV1 invocation readback rendererGatePowerV1'
        probe('good',[(settings,data),(main,diag)])
        self.assertTrue(all(assets['settings']['present'].values()))
        self.assertTrue(all(assets['diagnostics']['present'].values()))
        self.assertEqual(assets['settings']['sha256'],hashlib.sha256(data).hexdigest())
        probe('win',[(settings.replace('/',chr(92)),data),(main.replace('/',chr(92)),diag)])
        self.assertTrue(all(assets['settings']['present'].values()))
        self.assertTrue(all(assets['diagnostics']['present'].values()))
        probe('extension',[(settings[:-2]+'JS',data)])
        self.assertEqual(assets['settings'],dict(state='noncanonical'))
        probe('missing',[('sub/'+settings,data),(main,b'other')])
        self.assertEqual(assets['settings'],dict(state='missing'))
        self.assertFalse(any(assets['diagnostics']['present'].values()))
        probe('conflict',[(settings,data),(settings.upper(),data),(main,b'')])
        self.assertEqual(assets['settings'],dict(state='ambiguous'))
        self.assertEqual(assets['diagnostics'],dict(state='size-unqualified'))
        probe('case',[(settings.upper(),data)])
        self.assertEqual(assets['settings'],dict(state='noncanonical'))

    def test_native_marker_results_belong_only_to_verified_executable(self):
        observed = {'overlay-edge': True}
        package_identity(self.package, self.receipt, native_markers=observed)
        self.assertEqual(observed, {'overlay-edge': False}, 'a prior pin must not fill in a missing marker')
        exe = b'fixture-exe\0overlay-edge\0'
        path = self.make_zip('unqualified-delivery', [('YeManCC/YeManCC.exe', exe)])
        receipt = dict(zipSha256=hashlib.sha256(path.read_bytes()).hexdigest(), nativeSha256=self.native)
        with self.assertRaisesRegex(ValueError, 'EXE does not match'):
            package_identity(path, receipt, native_markers=observed)
        self.assertEqual(observed, {'overlay-edge': False})

    def test_reject_inconsistent_package_receipt(self):
        for field in ('zipSha256', 'nativeSha256'):
            with self.subTest(field=field), self.assertRaises(ValueError):
                check_pair(self.package, dict(self.receipt, **{field: '0' * 64}), self.package, self.package)


if __name__ == '__main__':
    unittest.main()
