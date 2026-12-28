import json
from pathlib import Path
import unittest
from zipfile import ZipFile

from fixtures.sleep_residency.output_scope import fixture_temporary_directory

from ai_log_reader import (input_activity_proof_projection, input_edge_foreground_projection, input_edge_item_projection, input_key_state_ledger_projection,
                           input_held_counts_projection, iter_summary_records, payload_records)
from verify_log_line_locator import verify_line
from hashlib import sha256

PROJECT = Path(__file__).absolute().parents[1]


ROW = dict(event='input-edge-window', schemaVersion=1, edgeScopeSchema=1, edgeItemScopeSchema=1,
           enabled=True, events=[dict(channel='raw-mouse', sequence=10, returnedInputs=0)])


class InputEdgeItemProjectionTest(unittest.TestCase):
    def test_long_and_short_windows_share_projection_and_long_witness_has_raw_locator(self):
        def line(row):
            return (json.dumps(row) + '\n').encode()

        sample = dict(ROW, events=[dict(ROW['events'][0], padding='x' * 68000)])
        conflicting = dict(sample, events=[dict(sample['events'][0], returnedInputs=5)])
        legacy = dict(sample)
        del legacy['edgeItemScopeSchema']
        v2 = dict(sample, edgeItemScopeSchema=2, events=[dict(sample['events'][0], flags=1024)])
        data = line(ROW) + line(sample) + line(conflicting) + line(legacy) + line(v2)
        with fixture_temporary_directory(PROJECT, prefix='ymcc-input-edge-', single_slot=True) as folder:
            archive = Path(folder) / 'fixture.zip'
            with ZipFile(archive, 'w') as z:
                z.writestr('focus-trace.log.1', data)
                z.writestr('nested/focus-trace.log', line(sample))
            witnesses = list(iter_summary_records(archive))[-1]['longInputEdgeWindowsV1']['witnesses']
            self.assertEqual([item['line'] for item in witnesses], [2, 3, 4, 5])
            self.assertEqual(witnesses[0]['inputEdgeItemDefaultsV1'], input_edge_item_projection(ROW))
            self.assertEqual(witnesses[1]['inputEdgeItemDefaultsV1'], {'state': 'conflicting-items'})
            self.assertNotIn('inputEdgeItemDefaultsV1', witnesses[2])
            self.assertEqual(witnesses[3]['inputEdgeItemDefaultsV2'], input_edge_item_projection(v2))
            self.assertNotIn('inputEdgeItemDefaultsV1', witnesses[3])
            digest = sha256(archive.read_bytes()).hexdigest()
            for item in witnesses:
                result = verify_line(archive, digest, item['entry'], item['archiveEntryOccurrence'],
                                     item['line'], item['byteOffset'], item['byteLength'], item['rawLineSha256'])
                self.assertEqual(result['state'], 'verified-line-bytes')

    def test_projection_keeps_raw_row_and_applies_to_root_focus_volumes(self):
        raw = (json.dumps(ROW) + '\n').encode()
        for name in ('focus-trace.log', 'focus-trace.log.1', 'nested/focus-trace.log'):
            record, = payload_records(name, raw, 1, 'json-lines')
            self.assertEqual(record['value'], ROW)
            if name.startswith('nested/'):
                self.assertNotIn('inputEdgeItemDefaultsV1', record)
            else:
                projection = record['inputEdgeItemDefaultsV1']
                self.assertEqual(projection['state'], 'reported-item-defaults')
                self.assertEqual(projection['defaultsForMissingFieldsInEachItem'],
                                 dict(sourceId=0, requestedInputs=0, returnedInputs=0, inputIndex=0))

    def test_legacy_and_conflicting_values_are_not_reconstructed(self):
        legacy = dict(ROW)
        del legacy['edgeItemScopeSchema']
        self.assertIsNone(input_edge_item_projection(legacy))
        for changes, state in (
            (dict(edgeItemScopeSchema=True), 'unsupported-schema'),
            (dict(enabled=False), 'invalid-window'),
            (dict(events=[]), 'invalid-window'),
            (dict(events=[dict(channel='YMCC-self-send-return')]), 'conflicting-items'),
            (dict(events=[dict(channel='raw-mouse', returnedInputs=False)]), 'conflicting-items'),
            (dict(events=[dict(channel='raw-mouse', sourceId=2)]), 'conflicting-items'),
            (dict(events=[dict(channel='raw-mouse', injectedGamepadForeground={})]), 'conflicting-items'),
        ):
            with self.subTest(changes=changes):
                self.assertEqual(input_edge_item_projection(dict(ROW, **changes)), {'state': state})

    def test_v2_uses_own_item_sources_and_keeps_raw_rows(self):
        events = [dict(channel='passive-keyboard-hook', sequence=1, down=True, eventTime32=123),
                  dict(channel='raw-keyboard', sequence=2, deviceHandle=42, down=False),
                  dict(channel='passive-mouse-hook', sequence=3, message=522, wheelDelta=-120),
                  dict(channel='raw-mouse', sequence=4, flags=1024, deviceHandle=42, wheelDelta=120)]
        row = dict(ROW, edgeItemScopeSchema=2, events=events)
        record, = payload_records('focus-trace.log', (json.dumps(row) + '\n').encode(), 1, 'json-lines')
        projection = record['inputEdgeItemDefaultsV2']
        self.assertNotIn('inputEdgeItemDefaultsV1', record)
        self.assertEqual(record['value'], row)
        self.assertEqual(projection['eventCount'], 4)
        self.assertEqual(projection['copyByChannel'], {'passive-mouse-hook': {'code': 'message'}, 'raw-mouse': {'code': 'flags'}})
        self.assertIs(projection['defaultsByChannel']['raw-mouse']['down'], False)
        self.assertNotIn('wheelDelta', projection['defaultsByChannel']['raw-mouse'])
        self.assertEqual(projection['state'], 'reported-item-defaults')

    def test_v2_conflicts_do_not_offer_partial_reconstruction(self):
        for item in (dict(channel='raw-mouse'), dict(channel='raw-mouse', flags=True),
                     dict(channel='raw-mouse', flags=1 << 32), dict(channel='raw-mouse', flags=1, code=2),
                     dict(channel='raw-mouse', flags=1, down=0), dict(channel='raw-keyboard', eventTime32=1),
                     dict(channel='passive-keyboard-hook', deviceHandle=4), dict(channel='passive-mouse-hook', flags=2)):
            with self.subTest(item=item):
                self.assertEqual(input_edge_item_projection(dict(ROW, edgeItemScopeSchema=2, events=[item])),
                                 {'state': 'conflicting-items'})
        base = dict(ROW, edgeItemScopeSchema=2, events=[dict(channel='raw-mouse', flags=1, code=1, down=False)])
        self.assertEqual(input_edge_item_projection(base)['state'], 'reported-item-defaults')
        for changes in (dict(coverage='explicit scope'), dict(overwrittenOldest=1), dict(hookPostFailures=1)):
            with self.subTest(changes=changes):
                self.assertEqual(input_edge_item_projection(dict(base, **changes)), {'state': 'invalid-window'})


class InputEdgeForegroundProjectionTest(unittest.TestCase):
    def row(self):
        defaults = dict(version=1, capturePhase='event-callback', senderPidProven=False, consumerReceiptProven=False)
        def event(seq, hwnd, pid):
            return dict(channel='passive-keyboard-hook', sequence=seq, code=0xc3, flags=0x10,
                        injectedGamepadForeground=dict(windowBefore=hwnd, windowAfter=hwnd, pidKnown=True,
                            foregroundPid=pid, foregroundPidReadError=None, sameWindowAcrossPidQuery=True))
        return dict(event='input-edge-window', schemaVersion=1, edgeScopeSchema=1, enabled=True,
                    injectedGamepadForegroundDefaultsV1=defaults,
                    events=[event(1, 123, 456), dict(channel='raw-keyboard', sequence=2), event(3, 124, 457)])

    def test_foreground_defaults_are_scoped_and_long_witness_binds_raw_bytes(self):
        row = self.row()
        expected = dict(state='reported-foreground-defaults', observationCount=2,
                        defaultsForMissingFieldsInEachExistingObservation=row['injectedGamepadForegroundDefaultsV1'])
        line = lambda val: (json.dumps(val) + '\n').encode()
        record, = payload_records('focus-trace.log', line(row), 1, 'json-lines')
        self.assertEqual(record['value'], row)
        self.assertEqual(record['inputEdgeForegroundDefaultsV1'], expected)
        nested, = payload_records('nested/focus-trace.log', line(row), 1, 'json-lines')
        self.assertNotIn('inputEdgeForegroundDefaultsV1', nested)
        legacy = row.copy()
        del legacy['injectedGamepadForegroundDefaultsV1']
        self.assertIsNone(input_edge_foreground_projection(legacy))
        with fixture_temporary_directory(PROJECT, prefix='ymcc-input-edge-', single_slot=True) as folder:
            archive = Path(folder) / 'fixture.zip'
            with ZipFile(archive, 'w') as z:
                z.writestr('focus-trace.log.1', line(dict(row, padding='x' * 68000)))
            witness, = list(iter_summary_records(archive))[-1]['longInputEdgeWindowsV1']['witnesses']
            self.assertEqual(witness['inputEdgeForegroundDefaultsV1'], expected)
            result = verify_line(archive, sha256(archive.read_bytes()).hexdigest(), witness['entry'],
                                 witness['archiveEntryOccurrence'], witness['line'], witness['byteOffset'],
                                 witness['byteLength'], witness['rawLineSha256'])
            self.assertEqual(result['state'], 'verified-line-bytes')

    def test_foreground_rejects_conflicts_and_does_not_backfill_missing_queries(self):
        for changes in (dict(windowAfter=999), dict(foregroundPid=0), dict(pidKnown=False),
                        dict(foregroundPidReadError=5), dict(senderPidProven=True), dict(consumerReceiptProven=0)):
            with self.subTest(changes=changes):
                row = self.row()
                row['events'][-1]['injectedGamepadForeground'].update(changes)
                self.assertEqual(input_edge_foreground_projection(row), {'state': 'conflicting-observations'})
        for changes in (dict(edgeItemScopeSchema=2), dict(overwrittenOldest=1), dict(coverage='explicit'),
                        dict(events=self.row()['events'][:2])):
            with self.subTest(changes=changes):
                self.assertEqual(input_edge_foreground_projection(dict(self.row(), **changes)), {'state': 'invalid-window'})
        row = self.row()
        row['injectedGamepadForegroundDefaultsV1']['senderPidProven'] = 0
        self.assertEqual(input_edge_foreground_projection(row), {'state': 'unsupported-schema'})


class InputKeyStateLedgerProjectionTest(unittest.TestCase):
    def row(self):
        return dict(event='input-signal-activity', schemaVersion=1, activityScopeSchema=1, configChanged=False,
                    keyStateEvidence=dict(schemaVersion=1, upstreamLedgerCopiesV1=1, selectionPerformed=True,
                                          callingThreadQueueReadOk=None, keys=[]),
                    totalRows=3, omittedRows=0, omittedActiveRows=0, omittedHeldRows=0, heldStateMayHaveGaps=False,
                    countersSaturated=False, contentionCounterWrapped=False, droppedContention=0, droppedOverflow=0,
                    rejectedInvalid=0, discardedOnReset=0, discardedHeldOnReset=0, discardedStaleEpoch=0)

    def test_reads_only_own_row_from_root_focus_and_preserves_raw_fields(self):
        row = self.row()
        for name in ('focus-trace.log', 'focus-trace.log.1', 'nested/focus-trace.log', 'virtual-gamepad.log'):
            record, = payload_records(name, (json.dumps(row) + '\n').encode(), 1, 'json-lines')
            self.assertEqual(record['value'], row)
            if name in ('focus-trace.log', 'focus-trace.log.1'):
                fields = record['inputKeyStateLedgerCopiesV1']['restoredKeyStateFields']
                self.assertEqual(len(fields), 13)
                self.assertEqual(fields['upstreamTotalRows'], 3)
                self.assertIs(fields['upstreamCountersSaturated'], False)
            else:
                self.assertNotIn('inputKeyStateLedgerCopiesV1', record)

    def test_unknown_and_boundary_rows_are_not_expanded(self):
        row = self.row()
        del row['keyStateEvidence']['upstreamLedgerCopiesV1']
        self.assertIsNone(input_key_state_ledger_projection(row))
        for group, changes, expected in (
            ('inner', dict(upstreamLedgerCopiesV1=True), 'unsupported-schema'),
            ('inner', dict(callingThreadQueueReadOk=False), 'invalid-window'),
            ('inner', dict(upstreamOmittedRows=False), 'conflicting-ledgers'),
            ('inner', dict(upstreamTotalRows=4), 'conflicting-ledgers'),
            ('outer', dict(configChanged=True), 'invalid-window'),
            ('outer', dict(droppedOverflow=1), 'conflicting-ledgers'),
            ('outer', dict(totalRows=1 << 64), 'conflicting-ledgers'),
            ('outer', dict(countersSaturated=0), 'conflicting-ledgers'),
        ):
            with self.subTest(changes=changes):
                row = self.row()
                (row if group == 'outer' else row['keyStateEvidence']).update(changes)
                self.assertEqual(input_key_state_ledger_projection(row), {'state': expected})
        row = self.row()
        del row['totalRows']
        self.assertEqual(input_key_state_ledger_projection(row), {'state': 'conflicting-ledgers'})

    def held_row(self):
        queue = dict(schemaVersion=1, callingThreadQueueReadOk=True, callingThreadQueueError=None)
        row = self.row()
        row['keyStateEvidence'].update(queue)
        return dict(row, activityProofLimitsV1=1, heldOnlyZeroCountsV1=1, recordedEvents=0, totalRows=2,
                    diagnosticFailures=0, unknownSelfSourceBatches=0, rawMouseCallbacksNotDecoded=0,
                    keyboardModifiers=queue, selfSendBatches=[], eventRows=[
                        dict(channel='YMCC-SendInput-count-prefix-assumption', events=0, selfHeldAssumption=True, observedHeld=None),
                        dict(channel='existing-raw-keyboard', events=0, selfHeldAssumption=None, observedHeld=True)])

    def test_held_counts_standalone_rotation_and_strict_defaults(self):
        row = self.held_row()
        fields = dict(downs=0, ups=0, repeatDowns=0, orphanUps=0, deltaSum=0, positiveDelta=0, negativeDelta=0)
        for name in ('focus-trace.log', 'focus-trace.log.1', 'nested/focus-trace.log', 'virtual-gamepad.log'):
            record, = payload_records(name, (json.dumps(row) + '\r\n').encode(), 1, 'json-lines')
            self.assertEqual(record['value'], row)
            if name in ('focus-trace.log', 'focus-trace.log.1'):
                self.assertEqual(record['inputHeldOnlyZeroCountsV1'],
                                 dict(state='restorable', itemCount=2, zeroFieldsPerItem=fields))
            else:
                self.assertNotIn('inputHeldOnlyZeroCountsV1', record)
        del row['heldOnlyZeroCountsV1']
        self.assertIsNone(input_held_counts_projection(row, recognize_inline=True))
        for item in row['eventRows']:
            item.update(fields)
        self.assertIsNone(input_held_counts_projection(row))
        self.assertEqual(input_held_counts_projection(row, recognize_inline=True), dict(state='inline'))
        row['eventRows'][1]['downs'] = False
        self.assertIsNone(input_held_counts_projection(row, recognize_inline=True))

    def test_held_counts_never_restore_partial_or_unqualified_rows(self):
        row = self.held_row()
        for changes in (dict(heldOnlyZeroCountsV1=True), dict(heldOnlyZeroCountsV1=2), dict(activityProofLimitsV1=False),
                        dict(omittedRows=1), dict(configChanged=True), dict(heldStateMayHaveGaps=True), dict(recordedEvents=False),
                        dict(recordedEvents=1), dict(totalRows=3), dict(eventRows=[]), dict(diagnosticFailures=1),
                        dict(unknownSelfSourceBatches=1), dict(rawMouseCallbacksNotDecoded=1), dict(selfSendBatches=[{}]),
                        dict(keyboardModifiers={'schemaVersion': 1, 'callingThreadQueueReadOk': True}),
                        dict(keyboardModifiers=dict(row['keyboardModifiers'], schemaVersion=True)),
                        dict(keyStateEvidence=dict(row['keyStateEvidence'], callingThreadQueueError=5)),
                        dict(totalRows=65, eventRows=[row['eventRows'][0]] * 65)):
            with self.subTest(changes=changes):
                self.assertNotEqual(input_held_counts_projection(dict(row, **changes))['state'], 'restorable')
        for changes in (dict(events=True), dict(events=1), dict(downs=0), dict(ups=1), dict(deltaSum=False),
                        dict(channel='future'), dict(observedHeld=1), dict(selfHeldAssumption=True)):
            with self.subTest(changes=changes):
                bad = self.held_row()
                bad['eventRows'][1].update(changes)
                self.assertNotEqual(input_held_counts_projection(bad)['state'], 'restorable')

    def test_activity_proof_limits_are_same_row_and_root_only(self):
        row = dict(self.row(), activityProofLimitsV1=1)
        for name in ('focus-trace.log', 'focus-trace.log.1', 'nested/focus-trace.log', 'virtual-gamepad.log'):
            record, = payload_records(name, (json.dumps(row) + '\r\n').encode(), 1, 'json-lines')
            self.assertEqual(record['value'], row)
            if name in ('focus-trace.log', 'focus-trace.log.1'):
                projection = record['inputActivityProofLimitsV1']
                self.assertEqual(projection['state'], 'restorable')
                flags = projection['restoredActivityFields']
                self.assertEqual(len(flags), 11)
                self.assertIs(flags['downstreamDeliveryProven'], False)
                self.assertIs(flags['batchFieldsMayStraddleWindows'], True)
            else:
                self.assertNotIn('inputActivityProofLimitsV1', record)
        self.assertIsNone(input_activity_proof_projection(self.row()))
        for changes, expected in (
            (dict(activityProofLimitsV1=True), 'unsupported-schema'),
            (dict(activityScopeSchema=2), 'unsupported-schema'),
            (dict(emptyIsAbsenceProof=False), 'conflicting-inline-proof-fields'),
            (dict(configChanged=True), 'unqualified-ledger'),
            (dict(droppedOverflow=1), 'unqualified-ledger'),
            (dict(keyStateEvidence={}), 'unqualified-ledger'),
        ):
            with self.subTest(changes=changes):
                self.assertEqual(input_activity_proof_projection(dict(row, **changes)), {'state': expected})


if __name__ == '__main__':
    unittest.main()
