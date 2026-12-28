import json
from pathlib import Path
import unittest
from zipfile import ZipFile

from fixtures.sleep_residency.output_scope import fixture_temporary_directory

from audit_focus_export_drain import SIDECAR, audit
from ai_log_reader import KEY_STATE_LEDGER_COPY_FIELDS, KEY_STATE_LEDGER_FLAGS
from verify_log_line_locator import verify_line

PROJECT = Path(__file__).absolute().parents[1]


OP = dict(schema=1, id='42-100-2', writerPid=42, writerProcessCreation100ns='800',
          ordinal='2', startedTickMs='100', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
RECEIPT = dict(attempted=True, drained=True, enabled=True, emissionAttempted=True,
               status='emission-attempted-no-sink-ack', drainId=4, events=1, lastEventSequence=8,
               overwritten=0, recorderContention=2)
ROW = dict(event='input-edge-window', schemaVersion=1, writerEnvelopeSchema=1,
           writerPid=42, writerProcessCreation100ns='800', enabled=True, drainId=4, drainTick=101,
           events=[{'sequence': 8}], overwrittenOldest=0, droppedContention=2)


class FocusDrainTests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(fixture_temporary_directory(PROJECT, prefix='ymcc-focus-drain-', single_slot=True))
        self.path = Path(folder) / 'export.zip'

    def read(self, *, members=None, legacy=False, op=OP, receipt=RECEIPT, include_activity_lanes=False):
        if members is None:
            members = {'focus-trace.log': [ROW]}
        sidecar = dict(exportEntry='logs.exportAll', edgeDrainAtExport=receipt)
        if not legacy:
            sidecar['exportOperation'] = op
        with ZipFile(self.path, 'w') as bundle:
            bundle.writestr('YeManCC-export-manifest.txt', 'processId=42\nexportOperation=' + json.dumps(OP) + '\n')
            bundle.writestr(SIDECAR, json.dumps(sidecar))
            for name, rows in members.items():
                bundle.writestr(name, b''.join(r if isinstance(r, bytes) else (json.dumps(r) + '\n').encode() for r in rows))
        return audit(self.path, include_activity_lanes=include_activity_lanes)

    def test_activity_lanes_bound_legacy_mirrors_full_and_steady_windows_and_parse_gaps(self):
        mirror = dict(event='focus-shortcut-input', privateEvidence='do-not-emit')
        steady = dict(event='input-edge-window', schemaVersion=1, edgeScopeSchema=1, edgeItemScopeSchema=2,
                      enabled=True, events=[dict(channel='raw-mouse', flags=1)])
        full = dict(ROW, coverage='original context')
        invalid = dict(event='input-signal-activity', schemaVersion=1, activityScopeSchema=1,
                       keyStateEvidence={'upstreamLedgerCopiesV1': True})
        result = self.read(members={'focus-trace.log': [full, steady, mirror],
                                    'focus-trace.log.1': [invalid, b'{broken\n'],
                                    'virtual-gamepad.log': [mirror, mirror],
                                    'nested/focus-trace.log': [full]}, include_activity_lanes=True)
        self.assertEqual(result['state'], 'matching-row-with-parse-gaps')
        view = result['activityLanesV1']
        self.assertEqual(view['state'], 'retained-scan-with-gaps')
        self.assertEqual([m['member'] for m in view['members']], ['focus-trace.log', 'focus-trace.log.1', 'virtual-gamepad.log'])
        self.assertEqual(view['members'][1]['rowsNotParsed'], 1)
        groups = [{(g['kind'], g['encoding']): g['rows'] for g in m['groups']} for m in view['members']]
        self.assertEqual(groups, [{('edge-window', 'full-scope'): 1, ('edge-window', 'item-v2-restorable'): 1,
                                   ('shortcut-boundary', 'physical-row-only'): 1},
                                  {('activity-window', 'ledger-unsupported-schema'): 1},
                                  {('shortcut-boundary', 'physical-row-only'): 2}])
        self.assertNotIn('do-not-emit', json.dumps(view))
        for member in view['members']:
            for group in member['groups']:
                ref = group['firstRetainedRow']
                checked = verify_line(self.path, result['archiveSha256'], ref['member'], ref['archiveEntryOccurrence'],
                                      ref['line'], ref['byteOffset'], ref['byteLength'], ref['rawLineSha256'])
                self.assertEqual(checked['state'], 'verified-line-bytes')

    def test_activity_lanes_do_not_resolve_duplicate_root_member_or_require_sidecar(self):
        from warnings import catch_warnings, simplefilter

        with ZipFile(self.path, 'w') as bundle, catch_warnings():
            simplefilter('ignore', UserWarning)
            for _ in range(2):
                bundle.writestr('focus-trace.log', b'{"event":"focus-shortcut-input"}\n')
            bundle.writestr('virtual-gamepad.log.1', b'{"event":"input-signal-activity"}\n')
        result = audit(self.path, include_activity_lanes=True)
        self.assertNotIn('focusRow', result)
        view = result['activityLanesV1']
        self.assertEqual(view['state'], 'retained-scan-with-gaps')
        self.assertEqual(view['members'][0], dict(member='focus-trace.log', lane='focus', state='ambiguous-member', occurrences=2))
        self.assertEqual(view['members'][1]['groups'][0]['encoding'], 'unmarked')

    def test_activity_proof_groups_carry_exact_locators_without_printing_payloads(self):
        row = dict(event='input-signal-activity', schemaVersion=1, activityScopeSchema=1, configChanged=False,
                   activityProofLimitsV1=1, privateEvidence='do-not-emit',
                   keyStateEvidence=dict(schemaVersion=1, selectionPerformed=True, callingThreadQueueReadOk=None,
                                         upstreamLedgerCopiesV1=1))
        row.update({key: False if key in KEY_STATE_LEDGER_FLAGS else 0 for key in KEY_STATE_LEDGER_COPY_FIELDS.values()})
        def wire(value):
            return (json.dumps(value, separators=(',', ':')) + '\r\n').encode()

        result = self.read(members={'focus-trace.log': [wire(row), wire(dict(row, droppedOverflow=1)),
                                                       wire(dict(row, completeInputCoverage=False))],
                                    'focus-trace.log.1': [wire(row)], 'virtual-gamepad.log': [wire(row)],
                                    'nested/focus-trace.log': [wire(row)]}, include_activity_lanes=True)
        view = result['activityLanesV1']
        self.assertEqual([[(g['encoding'], g['rows']) for g in item['groups']] for item in view['members']], [
            [('proof-limits-conflicting-inline-proof-fields', 1), ('proof-limits-restorable', 1),
             ('proof-limits-unqualified-ledger', 1)], [('proof-limits-restorable', 1)],
            [('proof-limits-unexpected-lane', 1)],
        ])
        self.assertNotIn('do-not-emit', json.dumps(view))
        for member in view['members']:
            for group in member['groups']:
                ref = group['firstRetainedRow']
                self.assertEqual(verify_line(self.path, result['archiveSha256'], ref['member'], ref['archiveEntryOccurrence'],
                                             ref['line'], ref['byteOffset'], ref['byteLength'], ref['rawLineSha256'])['state'],
                                 'verified-line-bytes')

    def test_held_activity_is_separate_from_focus_failures_and_never_exposes_keys(self):
        item = dict(channel='YMCC-SendInput-request', events=0, observedHeld=None,
                    selfHeldAssumption=True, privateEvidence='do-not-emit')
        row = dict(event='input-signal-activity', schemaVersion=1, activityScopeSchema=1, configChanged=False,
                   activityProofLimitsV1=1, recordedEvents=0, diagnosticFailures=0, rawMouseCallbacksNotDecoded=0,
                   selfSendBatches=[], unknownSelfSourceBatches=0,
                   keyboardModifiers=dict(schemaVersion=1, callingThreadQueueReadOk=True, callingThreadQueueError=None),
                   keyStateEvidence=dict(schemaVersion=1, selectionPerformed=True, callingThreadQueueReadOk=True,
                                         callingThreadQueueError=None, upstreamLedgerCopiesV1=1))
        row.update({key: False if key in KEY_STATE_LEDGER_FLAGS else 0 for key in KEY_STATE_LEDGER_COPY_FIELDS.values()})
        marked = dict(row, totalRows=1, eventRows=[item], heldOnlyZeroCountsV1=1)
        inline = dict(row, totalRows=1, eventRows=[dict(item, downs=0, ups=0, repeatDowns=0, orphanUps=0,
                                                      deltaSum=0, positiveDelta=0, negativeDelta=0)])
        result = self.read(members={'focus-trace.log.1': [marked, inline, dict(marked, diagnosticFailures=1),
                                                          dict(event='focus-isolation-submit-failed')],
                                    'virtual-gamepad.log': [marked]}, include_activity_lanes=True)
        view = result['activityLanesV1']
        self.assertNotIn('do-not-emit', json.dumps(view))
        self.assertEqual({g['encoding']: g['firstRetainedRow']['line'] for g in view['members'][0]['groups']},
                         {'held-counts-restorable': 1, 'held-counts-inline': 2,
                          'held-counts-invalid-window': 3, 'unclassified': 4})
        self.assertEqual(view['members'][1]['groups'][0]['encoding'], 'held-counts-unexpected-lane')

    def test_isolation_submit_labels_are_not_attempt_counts(self):
        base = dict(event='focus-isolation-submit-failed', failures=3, skipped=1102, rejected=0)
        rows = [dict(base, outcome=label, neutralCleanup=cleanup) for label, cleanup in (
            ('failed', True), ('skipped', False), ('missing', False), ('rejected', True),
            ('failed', 1), ('accepted', False), ('not-an-event-label', True))]
        result = self.read(members={'focus-trace.log': rows, 'virtual-gamepad.log': rows}, include_activity_lanes=True)
        focus, virtual = result['activityLanesV1']['members']
        self.assertEqual(virtual['groups'], [])
        self.assertEqual({g['encoding']: g['rows'] for g in focus['groups']}, {
            'failed-neutral-cleanup': 1, 'skipped-non-cleanup': 1, 'missing-non-cleanup': 1,
            'rejected-neutral-cleanup': 1, 'unclassified': 3})
        self.assertNotIn('not-an-event-label', json.dumps(focus))

    def test_same_call_projection_and_writer_identity_are_lane_specific(self):
        detail = dict(submitPadCalled=True, hostSubmission='frame-skipped-context-retired',
                      hostActive=False, deviceWriteAttempted=None, focusIsolationSemanticNeutral=None,
                      sourceContextReason='host-epoch-changed', publicationReason=None)
        row = dict(event='focus-isolation-submit-failed', outcome='failed', neutralCleanup=True, pid=42,
                   writerProcessCreation100ns='800', submitEvidenceV1=detail)
        focus = dict(row, writerEnvelopeSchema=1, writerPid=42, pid=999)
        pre = dict(detail, submitPadCalled=False, hostSubmission='publication-suppressed',
                   publicationReason='focus-isolation-host-unavailable', sourceContextReason=None)
        result = self.read(members={'focus-trace.log': [focus, row, dict(focus, writerEnvelopeSchema=True),
                                                        dict(focus, writerProcessCreation100ns='801')],
                                    'native-lifecycle.log.1': [row, dict(row, writerProcessCreation100ns='0800'),
                                                               dict(row, pid=999, writerPid=42), ROW,
                                                               dict(row, outcome='skipped', submitEvidenceV1=pre)],
                                    'nested/native-lifecycle.log': [row]}, include_activity_lanes=True)
        focused, native = result['activityLanesV1']['members']
        label = 'failed-neutral-cleanup:submit-return:frame-skipped-context-retired:absent:host-epoch-changed'
        for view in (focused, native):
            self.assertEqual({g['writerRelation']:g['rows'] for g in view['groups'] if g['encoding']==label},
                             {'export-writer': 1, 'other-writer': 1, 'unknown': 2 if view is focused else 1})
        self.assertEqual(len(native['groups']), 4)
        self.assertEqual(native['groups'][-1]['encoding'], 'skipped-neutral-cleanup:pre-submit-host-unavailable')

    def test_submit_projection_rejects_contradictions_and_does_not_echo_untrusted_text(self):
        detail = dict(submitPadCalled=True, hostSubmission='not-running', hostActive=None,
                      deviceWriteAttempted=None, focusIsolationSemanticNeutral=None,
                      sourceContextReason=None, publicationReason=None)
        rows = [dict(event='focus-isolation-submit-failed', outcome='failed', neutralCleanup=False,
                     submitEvidenceV1=dict(detail, **changes)) for changes in (
                     dict(sourceContextReason='do-not-emit'), dict(hostSubmission=[]), dict(hostSubmission='frame-accepted'),
                     dict(hostSubmission='publication-suppressed'), dict(deviceWriteAttempted=0),
                     dict(submitPadCalled=False), dict(unexpected='do-not-emit'))]
        view = self.read(members={'native-lifecycle.log': rows}, include_activity_lanes=True)['activityLanesV1']
        self.assertNotIn('do-not-emit', json.dumps(view))
        self.assertEqual({g['encoding'].split(':')[-1]:g['rows'] for g in view['members'][0]['groups']},
                         {'unsupported-label': 3, 'outcome-conflict': 1, 'invalid-shape': 2, 'path-conflict': 1})

    def test_submit_mirrors_require_unique_writer_sequence_and_consistent_facts(self):
        detail = dict(submitPadCalled=True, hostSubmission='not-running', hostActive=None,
                      deviceWriteAttempted=None, focusIsolationSemanticNeutral=None,
                      sourceContextReason=None, publicationReason=None)
        native = dict(event='focus-isolation-submit-failed', outcome='failed', neutralCleanup=True, pid=42,
                      writerProcessCreation100ns='800', epoch=7, hostGen=5, powerGeneration=1,
                      neutralFrames=4, cleanupFrames=3, failures=2, skipped=0, rejected=0,
                      submitObservationV1=8, submitEvidenceV1=detail, time='2026-12-13T17:14:49.551')
        focus = dict(native, writerPid=42, writerEnvelopeSchema=1, time='2026-12-13T17:14:49.552')

        def compare(left, right, **other):
            result = self.read(members={'native-lifecycle.log': left, 'focus-trace.log.1': right, **other},
                               include_activity_lanes=True)
            return result['activityLanesV1']['exportWriterSubmitMirrorsV1']

        summary = compare([native], [focus])
        self.assertEqual(summary['paired'], 1)
        self.assertEqual(summary['firstPair']['submitObservationV1'], 8)
        self.assertEqual(summary['firstPair']['native']['member'], 'native-lifecycle.log')
        self.assertEqual(summary['firstPair']['focus']['member'], 'focus-trace.log.1')
        self.assertEqual(compare([native], [])['nativeOnlyProducerGateUnknown'], 1)
        for gate, suffix in ((False, 'Off'), (True, 'On')):
            marked = dict(native, submitFocusGateAtLogV1=gate)
            copy = dict(focus, submitFocusGateAtLogV1=gate)
            self.assertEqual(compare([marked], [])['nativeOnlyProducerGate' + suffix], 1)
            self.assertEqual(compare([marked], [copy])['paired'], int(gate))
        self.assertEqual(compare([native], [dict(focus, submitFocusGateAtLogV1=True)])['conflictingIds'], 1)
        for gate in (None, 1, 'true'):
            self.assertEqual(compare([dict(native, submitFocusGateAtLogV1=gate)], [])['unqualifiedIds'], 1)
        self.assertEqual(compare([native], [focus], **{'focus-trace.log':[focus]})['duplicateIds'], 1)
        self.assertEqual(compare([native], [dict(focus, failures=1)])['conflictingIds'], 1)
        self.assertEqual(compare([native], [dict(focus, submitEvidenceV1=dict(detail, hostActive=False))])['conflictingIds'], 1)
        self.assertEqual(compare([native], [dict(focus, writerProcessCreation100ns='900')])['nativeOnlyIds'], 1)
        self.assertEqual(compare([native], [dict(focus, writerPid=True)])['unqualifiedIds'], 1)
        self.assertEqual(compare([native], [dict(focus, submitObservationV1=True)])['unsequencedRows'], 1)
        self.assertEqual(compare([native, b'broken\n'], [focus])['state'], 'scan-incomplete')
        from unittest.mock import patch
        with patch('audit_focus_export_drain.SUBMIT_PAIR_LIMIT', 1):
            self.assertEqual(compare([native], [focus])['state'], 'record-limit-exceeded')
        for row in (native, focus):
            del row['submitObservationV1']
        self.assertEqual(compare([native], [focus])['unsequencedRows'], 2)
        self.assertEqual(compare([native], [focus])['paired'], 0)

    def test_matching_rotation_long_row_and_exact_locator(self):
        row = dict(ROW, events=[{'sequence': 8, 'padding': 'x' * 68000}])
        other_writer = dict(ROW, writerProcessCreation100ns='999')
        result = self.read(members={'focus-trace.log': [other_writer], 'focus-trace.log.1': [row],
                                    'steam/focus-trace.log': [ROW]})
        self.assertEqual(result['state'], 'matching-retained-reported-drain')
        ref = result['focusRow']
        self.assertEqual(ref['member'], 'focus-trace.log.1')
        self.assertGreater(ref['byteLength'], 65536)
        self.assertFalse(result['durableWriteProven'])
        self.assertFalse(result['inputAbsenceProven'])
        self.assertEqual(verify_line(self.path, result['archiveSha256'], ref['member'], ref['archiveEntryOccurrence'],
                                    ref['line'], ref['byteOffset'], ref['byteLength'], ref['rawLineSha256'])['state'],
                         'verified-line-bytes')

    def test_stale_sidecar_even_with_identical_drain_payload(self):
        self.assertEqual(self.read(op=dict(OP, id='42-99-1', startedTickMs='99', ordinal='1'))['state'],
                         'sidecar-operation-mismatch')
        self.assertEqual(self.read(op=None)['state'], 'sidecar-operation-mismatch')
        self.assertEqual(self.read(legacy=True)['state'], 'legacy-candidate-only')

    def test_wrong_writer_does_not_match_and_duplicate_in_two_volumes_is_ambiguous(self):
        self.assertEqual(self.read(members={'focus-trace.log': [dict(ROW, writerPid=43),
                                                               dict(ROW, writerProcessCreation100ns='801')]})['state'],
                         'focus-row-not-found')
        self.assertEqual(self.read(members={'focus-trace.log': [ROW], 'focus-trace.log.1': [ROW]})['state'],
                         'multiple-focus-rows-for-writer-drain')

    def test_contradictory_row_payload_never_binds(self):
        for changes in ({'drainTick': 99}, {'events': []}, {'events': [{'sequence': True}]},
                        {'events': [{'sequence': 7}]}, {'droppedContention': 0}, {'overwrittenOldest': 1}):
            with self.subTest(changes=changes):
                self.assertEqual(self.read(members={'focus-trace.log': [dict(ROW, **changes)]})['state'],
                                 'focus-row-fields-disagree')

    def test_emission_failure_empty_receipt_and_parse_gap_stay_distinct(self):
        self.assertEqual(self.read(receipt=dict(RECEIPT, emissionAttempted=False))['state'],
                         'emission-not-established')
        self.assertEqual(self.read(receipt=dict(RECEIPT, drainId=True))['state'], 'receipt-fields-invalid')
        result = self.read(members={'focus-trace.log': [dict(ROW, events=[])]},
                           receipt=dict(RECEIPT, events=0, lastEventSequence=0))
        self.assertEqual(result['state'], 'matching-retained-reported-drain')
        self.assertFalse(result['inputAbsenceProven'])
        self.assertEqual(self.read(members={'focus-trace.log': [ROW, b'{broken']})['state'],
                         'matching-row-with-parse-gaps')

    def test_disabled_drain_can_retain_a_config_discard_boundary(self):
        receipt = dict(RECEIPT, enabled=False, events=0, lastEventSequence=0, discardedOnConfig=3)
        row = dict(ROW, enabled=False, events=[], discardedOnConfig=3)
        result = self.read(receipt=receipt, members={'focus-trace.log.1': [row]})
        self.assertEqual(result['state'], 'matching-retained-reported-drain')
        self.assertIs(result['diagnosticsEnabledAtDrain'], False)
        self.assertEqual(result['receiptDiscardedOnConfig'], 3)
        self.assertEqual(result['focusRowDiscardedOnConfig'], 3)
        self.assertIs(result['inputAbsenceProven'], False)
        self.assertIs(result['durableWriteProven'], False)
        old_receipt = dict(receipt)
        del old_receipt['discardedOnConfig']
        result = self.read(receipt=old_receipt, legacy=True, members={'focus-trace.log': [row]})
        self.assertEqual(result['state'], 'legacy-candidate-only')
        self.assertIsNone(result['receiptDiscardedOnConfig'])
        self.assertEqual(result['focusRowDiscardedOnConfig'], 3)
        for changes in ({'discardedOnConfig': 2}, {'discardedOnConfig': True}, {'enabled': True}):
            self.assertEqual(self.read(receipt=receipt, members={'focus-trace.log': [dict(row, **changes)]})['state'],
                             'focus-row-fields-disagree')
        for changes in ({'discardedOnConfig': 0}, {'discardedOnConfig': None}, {'enabled': 0}, {'overwritten': 1}):
            self.assertEqual(self.read(receipt=dict(receipt, **changes))['state'], 'receipt-fields-invalid')
        self.assertEqual(self.read(receipt=dict(receipt, status='diagnostics-disabled', emissionAttempted=False))['state'],
                         'emission-not-established')

    def test_repeat_evidence_distinguishes_window_lifetime_and_legacy(self):
        window, lifetime = 'coalescedRepeatDowns', 'coalescedRepeatDownsSinceRecorderStart'
        self.assertEqual(self.read()['focusRowRepeatEvidence'][lifetime], {'state': 'not-recorded'})
        report = self.read(members={'focus-trace.log': [dict(ROW, **{window: 0, lifetime: 12})]})
        self.assertEqual(report['focusRowRepeatEvidence'], {
            window: {'state': 'reported', 'count': 0}, lifetime: {'state': 'reported', 'count': 12}})
        bad = self.read(members={'focus-trace.log': [dict(ROW, **{lifetime: True})]})
        self.assertEqual(bad['focusRowRepeatEvidence'][lifetime], {'state': 'invalid'})


if __name__ == '__main__':
    unittest.main()
