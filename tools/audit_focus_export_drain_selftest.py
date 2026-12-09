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
        folder = self.enterContext(fixture_temporary_directory(PROJECT, prefix='ymcc-focus-drain-'))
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
