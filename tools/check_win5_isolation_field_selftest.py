"""Regression for the optional operator cycle note; no hardware interaction."""
import copy
import hashlib
import json
from pathlib import Path
import sys
import unittest
import zipfile
from unittest.mock import patch

sys.dont_write_bytecode = True
from fixtures.sleep_residency.output_scope import fixture_temporary_directory

from check_win5_isolation_field import (OPERATOR_TIMES, action_window, load_operator_cycle, operator_cycle_state, check_field,
                                        detail_gate_context, operator_observation, operator_receipt_clock, operator_retained_join)


class OperatorCycleTests(unittest.TestCase):
    def setUp(self):
        tmp = fixture_temporary_directory(Path(__file__).absolute().parents[1], prefix='win5-isolation-field-', single_slot=True)
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'operator.json'
        self.bounds = action_window('2026-12-08T12:20:20+08:00', '2026-12-08T12:20:40+08:00')
        self.note = dict(schemaVersion=1, fieldZipSha256='a'*64, sameGameInstance=True, game='Example',
            displayMode='Fullscreen', times=dict(zip(OPERATOR_TIMES, [
                f'2026-12-08T12:20:{i}+08:00' for i in (21, 23, 26, 29, 33, 42)])),
            responses=dict(baselineGame='responded', overlayYmcc='no-response', overlayGame='responded', returnGame='responded'),
            settings=dict(ordinaryIsolation='on', virtualController='off', highFrequencyLogs='off'))
        self.export = dict(zipSha256='a'*64, runningNativeBuildV1=dict(state='matching-same-writer-executing-marker'),
                           exportLocalClockV1=dict(state='reported', timeLocal='2026-12-08T12:20:42'))
        self.window = dict(state='linked-retained-edge-in-window', candidate=dict(
            anchorTimeLocal='2026-12-08T12:20:23.400', overlayTimeLocal='2026-12-08T12:20:23.401'))

    def load(self, note=None):
        self.path.write_text(json.dumps(self.note if note is None else note), encoding='utf-8')
        return load_operator_cycle(self.path, *self.bounds)

    def state(self, *, note=None, export=None, window=None):
        cycle, times = self.load(note)
        return operator_cycle_state(cycle, times, self.export if export is None else export,
                                    self.window if window is None else window)

    def test_return_continuation_reference_requires_markers_in_package_bytes(self):
        from check_win5_isolation_field import check_field_identity
        delivery = self.path.parent
        package = delivery / 'YeManCC.zip'
        original = delivery / 'field.zip'
        original.write_bytes(bytes(16))
        build = 'd'*64
        baseline = ['YMCC-NATIVE-BUILD:v1:' + build, 'native-foreground-admission', 'overlay-edge', 'worker-decision']
        required = ['helperTerminalPollPathV1', 'return-continuation-queue', 'return-continuation-work-entry',
                    'previousHelperAttemptId', 'returnContinuationObservedTick', 'queueSubmission']
        for missing in (None, *required):
            with self.subTest(missing=missing):
                exe = '\0'.join(baseline + [marker for marker in required if marker != missing]).encode() + b'\0'
                with zipfile.ZipFile(package, 'w') as archive:
                    archive.writestr('YeManCC/YeManCC.exe', exe)
                receipt = dict(nativeBuildId=build, zipSha256=hashlib.sha256(package.read_bytes()).hexdigest(),
                               nativeSha256=hashlib.sha256(exe).hexdigest(), verifiedMarkers=baseline+required)
                (delivery/'DELIVERY-VERIFIED.json').write_text(json.dumps(receipt), encoding='utf-8')
                legacy = check_field_identity(delivery, original)
                self.assertNotIn('referenceReturnContinuationMarkersV1', legacy)
                if missing is None:
                    report = check_field_identity(delivery, original, require_return_continuation=True)
                    self.assertEqual(report['referenceReturnContinuationMarkersV1'],
                                     {'verified': required, 'fieldReceiptsProven': False})
                    self.assertEqual(report['nextEvidenceDecisionV1']['state'], 'return-readable-original-export')
                else:
                    with patch('check_win5_isolation_field.log_identity') as field_read:
                        with self.assertRaisesRegex(ValueError, missing):
                            check_field_identity(delivery, original, require_return_continuation=True)
                        field_read.assert_not_called()

    def test_complete_high_frequency_off_reports_only_operator_evidence(self):
        cycle, _ = self.load()
        self.assertIn('operator-reported', cycle['scope'])
        self.assertEqual(self.state(), 'retained-edge-and-complete-operator-observations')

    def test_explicit_window_keeps_archive_decision_when_note_cannot_load(self):
        from check_win5_isolation_field import _identity_only_result
        byte_evidence = dict(state='nonempty-all-zero-file', bytes=389120,
                             nextCheck='return-readable-original-export', highFrequency='keep-off',
                             provesExportFailureCause=False)
        unreadable = dict(state='unreadable', archiveByteEvidenceV1=byte_evidence)
        for identity, expected in (
                (unreadable, 'return-readable-original-export'),
                (dict(state='unreadable'), 'verify-original-archive-before-build-decision'),
                (self.export, 'verify-operator-note-before-window-review')):
            for field_note in ('operator_note', 'operator_cycle'):
                with self.subTest(identity=identity, field_note=field_note), \
                     patch('check_win5_isolation_field._identity_report',
                           return_value=dict(state='field-build-unqualified', fieldIdentity=identity)), \
                     patch('check_win5_isolation_field.audit_zip') as audit:
                    report = check_field(None, self.path, None,
                                         '2026-12-08T12:20:20+08:00', '2026-12-08T12:20:40+08:00',
                                         **{field_note: self.path})
                    self.assertEqual(report['operatorNoteWithoutWindowV1']['state'], 'note-unreadable-or-unqualified')
                    decision = report['nextEvidenceDecisionV1']
                    self.assertEqual(decision['state'], expected)
                    self.assertEqual(decision['highFrequency'], 'keep-off')
                    self.assertFalse(decision['physicalOutcomeProven'])
                    if identity is unreadable:
                        self.assertEqual(decision['archiveByteEvidenceV1'], byte_evidence)
                    audit.assert_not_called()
        result = _identity_only_result(dict(state='field-build-unqualified', fieldIdentity=unreadable), None)
        self.assertEqual(result['nextEvidenceDecisionV1']['state'], 'return-readable-original-export')

    def test_window_from_note_does_not_invent_bounds_or_bypass_identity(self):
        from check_win5_isolation_field import assess_reported_note_window, validate_operator_cycle

        note, times = validate_operator_cycle(self.note)
        self.assertEqual(assess_reported_note_window(note),
                         ((self.note['times']['baselinePress'], self.note['times']['exportRequested']), None))
        identity = dict(state='native-digest-mismatch', zipSha256='a'*64)
        field_report = dict(state='field-build-unqualified', fieldIdentity=identity)
        with patch('check_win5_isolation_field.load_operator_template', return_value=(note, times)), \
             patch('check_win5_isolation_field._identity_report', return_value=dict(field_report)), \
             patch('check_win5_isolation_field.audit_zip') as audit:
            report = check_field(None, self.path, None, None, None, operator_note=self.path)
            self.assertEqual(report['state'], 'field-build-unqualified')
            self.assertEqual(report['operatorWindowSourceV1'], 'operator-reported-baseline-to-export')
            self.assertEqual(report['operatorWindow']['endLocalExclusive'], '2026-12-08T12:20:42')
            audit.assert_not_called()
        for gap, changes in (
                (dict(state='missing-comparable-clock-labels', fields=dict(overlayPress='not-reported')),
                 dict(overlayPress=None)),
                (dict(state='return-and-export-share-local-second', fields=['returnPress', 'exportRequested']),
                 dict(returnPress='2026-12-08T12:20:42+08:00', exportRequested='2026-12-08T12:20:42.5+08:00')),
                (dict(state='clock-labels-out-of-order', fields=['overlayOpen', 'overlayPress']),
                 dict(overlayPress='2026-12-08T12:20:22+08:00')),
                (dict(state='tied-clock-labels', fields=['overlayOpen', 'overlayPress']),
                 dict(overlayPress='2026-12-08T12:20:23+08:00')),
                (dict(state='mixed-utc-offsets'), dict(returnPress='2026-12-08T12:20:33+09:00'))):
            with self.subTest(gap=gap):
                partial, partial_times = validate_operator_cycle(dict(self.note, times=dict(self.note['times'], **changes)))
                with patch('check_win5_isolation_field.load_operator_template', return_value=(partial, partial_times)), \
                     patch('check_win5_isolation_field._identity_report', return_value=dict(field_report)), \
                     patch('check_win5_isolation_field.audit_zip') as audit:
                    report = check_field(None, self.path, None, None, None, operator_note=self.path)
                    self.assertEqual(report['operatorWindowSourceV1'], 'note-window-unavailable')
                    self.assertEqual(report['operatorNoteWithoutWindowV1']['state'], 'retained-without-window')
                    self.assertEqual(report['operatorWindowGapV1'], gap)
                    self.assertEqual(report['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                    self.assertNotIn('operatorWindow', report)
                    audit.assert_not_called()
        minute = dict(partial, fieldZipSha256='b'*64, reportedTimes=dict(note['reportedTimes'], overlayPress=None),
                      reportedUnjoinedClockLabelsV1={'overlayPress': dict(reason='minute-precision-only')})
        self.assertEqual(assess_reported_note_window(minute), (None, dict(state='missing-comparable-clock-labels',
                                                                        fields=dict(overlayPress='minute-precision-only'))))
        with patch('check_win5_isolation_field.load_operator_template', return_value=(minute, partial_times)), \
             patch('check_win5_isolation_field._identity_report', return_value=dict(field_report)):
            report = check_field(None, self.path, None, None, None, operator_note=self.path)
        self.assertEqual(report['operatorNoteWithoutWindowV1']['state'], 'field-zip-sha-mismatch')
        self.assertNotIn('operatorObservationV1', report['operatorNoteWithoutWindowV1'])
        self.assertNotIn('operatorWindowGapV1', report)

    def test_partial_note_keeps_independent_qualified_observations_without_window(self):
        from check_win5_isolation_field import check_field_identity, validate_operator_cycle

        note = dict(self.note, times=dict(self.note['times'], overlayPress=None),
                    responses=dict(self.note['responses'], overlayGame='unknown'))
        cycle = validate_operator_cycle(note)
        for check in (lambda: check_field(None, self.path, None, None, None, operator_note=self.path),
                      lambda: check_field_identity(None, self.path, operator_note=self.path)):
            with patch('check_win5_isolation_field.load_operator_template', return_value=cycle), \
                 patch('check_win5_isolation_field._identity_report', return_value=dict(fieldIdentity=self.export)), \
                 patch('check_win5_isolation_field.audit_zip') as audit:
                report = check()
                note_view = report['operatorNoteWithoutWindowV1']
                self.assertEqual(note_view['retainedOverlayJoinV1'], 'not-evaluated')
                observation = note_view['operatorObservationV1']
                self.assertEqual(observation['state'], 'operator-observation-incomplete')
                ymcc, game, returned = observation['phaseObservationsV1']['rows']
                self.assertEqual(ymcc['symptom'], 'ymcc-did-not-respond-in-overlay')
                self.assertIsNone(ymcc['reportedPressLocal'])
                self.assertEqual(game['response'], 'unknown')
                self.assertIsNone(game['symptom'])
                self.assertEqual(returned['response'], 'responded')
                self.assertEqual(report['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                self.assertFalse(report['nextEvidenceDecisionV1']['physicalOutcomeProven'])
                audit.assert_not_called()

    def test_high_detail_gate_context_preserves_microsecond_bounds_and_note_identity(self):
        note, _ = self.load()
        start, end, _ = action_window('2026-12-08T12:20:21.000500+08:00', '2026-12-08T12:20:26.000500+08:00')
        observations = [dict(line=i, timeLocal=f'2026-12-08T12:20:{sec}.000', value=value)
                        for i, (sec, value) in enumerate((('21', 'off'), ('26', 'on')), 1)]
        identity = dict(self.export, writerPid=37, exportVirtualDetail=dict(state='on'), exportGateTimelineV1=dict(
            state='reported', processId=37, observations=observations, historyAtLimit=False))
        explicit = detail_gate_context(identity, start, end, note)
        self.assertEqual(explicit['gateSource'], 'domainLogs.virtual')
        self.assertFalse(explicit['relevantSampleCoverageProven'])
        self.assertEqual(explicit['timelineReference'], 'operator-reported-setting')
        self.assertEqual(explicit['exportTimeSetting'], 'on')
        self.assertEqual(explicit['operatorSetting'], 'off')
        timeline = explicit['timeline']
        self.assertEqual(timeline['state'], 'opposite-state-reported-in-window')
        self.assertEqual(timeline['lastObservationBeforeWindow'], observations[0])
        self.assertEqual(timeline['observationsInWindow'], observations[1:])
        self.assertEqual(timeline['endLocalExclusive'], '2026-12-08T12:20:26.000500')
        self.assertFalse(explicit['continuousGateProven'] or explicit['receiptAdmissionDependsOnGate'])
        # The exact upper boundary excludes the transition.
        self.assertEqual(detail_gate_context(identity, start, end.replace(microsecond=0), note)['timeline']['state'],
                         'consistent-retained-timeline')
        capped = dict(identity, exportGateTimelineV1=dict(identity['exportGateTimelineV1'], historyAtLimit=True,
            observations=[dict(line=1, timeLocal='2026-12-08T12:20:20.000', value='on')]))
        capped_view = detail_gate_context(capped, start, end, note)
        self.assertEqual(capped_view['timeline']['state'], 'history-at-limit')
        self.assertTrue(capped_view['windowReconciliationRequired'])
        unqualified = detail_gate_context(dict(capped, writerPid=38), start, end, note)
        self.assertFalse(unqualified['windowReconciliationRequired'])
        capped['exportGateTimelineV1']['observations'].append(dict(line=2, timeLocal=start.isoformat(), value='off'))
        self.assertFalse(detail_gate_context(capped, start, end, note)['windowReconciliationRequired'])
        wrong = detail_gate_context(identity, start, end, dict(note, fieldZipSha256='b'*64))
        self.assertEqual(wrong['operatorSetting'], 'note-bound-to-different-archive')
        self.assertEqual(wrong['timelineReference'], 'export-time-setting-only')
        self.assertEqual(wrong['timeline']['expectedGate'], 'on')
        unknown = detail_gate_context(self.export, start, end)
        self.assertNotIn('timeline', unknown)
        self.assertEqual(unknown['timelineReference'], 'none')

    def test_detail_gate_manifest_pid_alone_cannot_qualify_window(self):
        start, end, _ = action_window('2026-12-08T12:20:21+08:00', '2026-12-08T12:20:26+08:00')
        identity = dict(self.export, exportVirtualDetail=dict(state='on'), exportGateTimelineV1=dict(
            state='reported', processId=37, historyAtLimit=False,
            observations=[dict(line=1, timeLocal='2026-12-08T12:20:20.000', value='on')]))
        identity.pop('writerPid', None)
        for export in (identity, dict(identity, writerPid=True), dict(identity, writerPid=38)):
            view = detail_gate_context(export, start, end)
            self.assertEqual(view['timeline']['state'], 'timeline-unqualified')
            self.assertFalse(view['continuousGateProven'] or view['relevantSampleCoverageProven'])
        matched = detail_gate_context(dict(identity, writerPid=37), start, end)
        self.assertEqual(matched['timeline']['state'], 'consistent-retained-timeline')

    def test_cross_archive_and_old_native_do_not_qualify(self):
        self.assertEqual(self.state(export=dict(self.export, zipSha256='b'*64)), 'field-zip-sha-mismatch')
        self.assertEqual(self.state(export=dict(self.export, runningNativeBuildV1={})), 'field-build-unqualified')

    def test_not_same_game_and_incomplete_observations(self):
        self.assertEqual(self.state(note=dict(self.note, sameGameInstance=False)), 'operator-reports-game-instance-changed')
        for key, value, expected in (('baselineGame', 'no-response', 'no-positive-operator-baseline'),
                                      ('returnGame', 'unknown', 'operator-observation-incomplete')):
            note = copy.deepcopy(self.note)
            note['responses'][key] = value
            self.assertEqual(self.state(note=note), expected)
        note = copy.deepcopy(self.note)
        note['settings']['ordinaryIsolation'] = 'off'
        self.assertEqual(self.state(note=note), 'ordinary-isolation-not-confirmed-on-by-operator')

    def test_manifest_stamp_only_checks_contradiction_in_same_clock_labels(self):
        self.assertEqual(self.state(export=dict(self.export, exportLocalClockV1=dict(
            state='reported', timeLocal='2026-12-08T12:20:41'))), 'operator-export-request-after-manifest-stamp')
        self.assertEqual(self.state(window={}), 'awaiting-qualified-retained-edge')

    def test_close_exclusive_and_no_cross_phase_anchors(self):
        for time in ('2026-12-08T12:20:22.999', '2026-12-08T12:20:29', '2026-12-08T12:20:30'):
            candidate = dict(self.window['candidate'], overlayTimeLocal=time)
            self.assertEqual(self.state(window=dict(self.window,candidate=candidate)),
                             'retained-anchors-outside-operator-overlay-interval')

    def test_rejects_close_export_and_time_order_conflicts(self):
        for key, value in (('exportRequested', '2026-12-08T12:20:32+08:00'),
                           ('exportRequested', '2026-12-08T12:20:38+08:00'),
                           ('overlayClose', '2026-12-08T12:20:23+08:00'),
                           ('overlayPress', '2026-12-08T12:20:26-08:00'),
                           ('returnPress', '2026-12-08T12:20:40+08:00')):
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                note = copy.deepcopy(self.note)
                note['times'][key] = value
                self.load(note)

    def test_export_window_check_does_not_round_away_microsecond_overrun(self):
        from check_log_field_inputs import export_local_window_check
        start, exact, _ = action_window('2026-12-08T12:20:42.123456+08:00', '2026-12-08T12:20:43+08:00')
        at = export_local_window_check(self.export, (start, exact))
        self.assertEqual(at['state'], 'no-late-start-warning')
        self.assertEqual(at['endState'], 'no-late-end-warning')
        past = export_local_window_check(self.export, (start, exact.replace(microsecond=1)))
        self.assertEqual(past['startLocal'], '2026-12-08T12:20:42.123456')
        self.assertEqual(past['endLocalExclusive'], '2026-12-08T12:20:43.000001')
        self.assertEqual(past['endState'], 'window-end-beyond-export-stamp-second')
        from check_win5_isolation_field import next_isolation_evidence
        report = dict(fieldIdentity=self.export, operatorWindowExportClockV1=past,
                      archiveReadCoverageComplete=True, admissionWindowV1=self.window)
        decision = next_isolation_evidence(report)
        self.assertEqual(decision['state'], 'reconcile-isolation-window-with-export-clock')
        self.assertEqual(decision['clockConflict'], past['endState'])
        self.assertEqual(decision['retainedWindowState'], self.window['state'])
        self.assertEqual(decision['highFrequency'], 'keep-off')
        self.assertNotIn('detailWindows', decision)
        late = export_local_window_check(self.export, (exact, exact.replace(microsecond=1000)))
        decision = next_isolation_evidence(dict(fieldIdentity=self.export, operatorWindowExportClockV1=late))
        self.assertEqual(decision['state'], 'reconcile-isolation-window-with-export-clock')
        self.assertEqual(decision['clockConflict'], late['state'])
        self.assertEqual(decision['highFrequency'], 'keep-off')

    def test_frontend_visibility_comparison_preserves_tied_labels_and_requires_same_power(self):
        from check_win5_isolation_field import frontend_visibility_relative_to_presentation
        stamp = '2026-12-12T12:28:59.152'
        present = dict(reportedTimeLocal=stamp, observedPowerGeneration=7, locator={'line': 2})
        surface = dict(state='binding-receipts-retained', bindingPower=7, rowsByPhase={'presented': 1},
                       receiptExamplesByPhase={'presented': [present]})
        witness = dict(timeLocal=stamp, reportedPowerGeneration=7, rawLineLocationV1={'line': 1})
        members = [dict(lastByState={'ui-visible': witness, 'ui-hidden': dict(witness, reportedPowerGeneration=8),
                                    'document-hidden': dict(witness, timeLocal='invalid')})]
        result = frontend_visibility_relative_to_presentation(surface, members)
        self.assertEqual(result['frontendWitnesses'], [dict(witness, visibility='ui-visible',
                                                           localLabelRelation='same-local-label')])
        self.assertFalse(result['overlaySessionJoinProven'])
        self.assertIsNone(frontend_visibility_relative_to_presentation(dict(surface, bindingPower=8), members))
        self.assertIsNone(frontend_visibility_relative_to_presentation(dict(surface, rowsByPhase={'presented': 2}),
                                                                        members))

    def test_retention_only_exposes_copy_context_for_matched_snapshot(self):
        from check_win5_isolation_field import isolation_retention_context
        name = 'native-lifecycle.log'
        boundary = dict(countsByState={'flush-failed': 1}, flushFailureCopyOutcomes={'completedCopyBytes': 423})
        common = dict(ordinaryExportSnapshotBoundary=dict(state='snapshot-operation-conflict', snapshotOperationMatched=False),
                      copyObservationEvidence=dict(ordinaryNativeActiveWriterBoundariesV1=dict(
                          nativeLifecycleWriterBoundary=boundary)),
                      bufferedNativeSinkEvidence=dict(wrapperState='recognized', writerPid='37', writerLifetimeKnown=False,
                                                     sinks=[dict(file=name, reported=dict(failureObservations=0))]))
        comparison = {'state': 'counts-agree'}
        rotated = {name + '.1': {'state': 'not-comparable'}}
        common.update(nativeLifecycleStagedParseComparisonV1=comparison,
                      nativeLifecycleRotatedStagedParseComparisonsV1=rotated)
        report = isolation_retention_context(common)
        self.assertNotIn('matchedSnapshotCopyBoundary', report['lanes'][name])
        self.assertNotIn('matchedSnapshotStagedParseComparison', report['lanes'][name])
        self.assertNotIn('matchedSnapshotRotatedStagedParseComparisons', report['lanes'][name])
        self.assertFalse(report['continuousCoverageProven'] or report['bufferWriterLifetimeKnown'])
        self.assertEqual(report['lanes'][name]['independentBufferSlot']['reported']['failureObservations'], 0)
        common['ordinaryExportSnapshotBoundary'].update(state='matched-staging-attempt', snapshotOperationMatched=True)
        matched = isolation_retention_context(common)
        self.assertEqual(matched['lanes'][name]['matchedSnapshotCopyBoundary'], boundary)
        self.assertEqual(matched['lanes'][name]['matchedSnapshotStagedParseComparison'], comparison)
        self.assertEqual(matched['lanes'][name]['matchedSnapshotRotatedStagedParseComparisons'], rotated)
        self.assertFalse(matched['continuousCoverageProven'])

    def test_tied_operator_labels_are_not_invented_or_ordered(self):
        coarse = copy.deepcopy(self.note)
        coarse['times']['returnPress'] = coarse['times']['overlayClose']
        note, times = self.load(coarse)
        self.assertEqual(note['reportedClockTiesV1'], [['overlayClose', 'returnPress']])
        self.assertEqual(operator_retained_join(times, self.window), 'anchors-and-worker-retained')
        worker = dict(reportedTimeLocal='2026-12-08T12:20:29', locator={'line': 99})
        candidate = dict(self.window['candidate'], workers=[worker])
        clock = operator_receipt_clock(times, dict(candidate=candidate, leaseStageCoverage={}))
        self.assertEqual(clock['groups']['workers']['examples'][0]['relation'],
                         'same-local-label-as-overlayClose-and-returnPress')
        coarse['times']['overlayOpen'] = coarse['times']['overlayPress'] = coarse['times']['overlayClose']
        note, times = self.load(coarse)
        self.assertEqual(operator_observation(note, times, self.export)['state'], 'complete-operator-observations')
        self.assertEqual(operator_retained_join(times, self.window), 'operator-overlay-clock-interval-collapsed')

    def test_unknown_game_instance_is_not_certified_or_treated_as_a_restart(self):
        partial = dict(self.note,sameGameInstance=None)
        note, times = self.load(partial)
        self.assertIsNone(note['reportedSameGameInstance'])
        observation = operator_observation(note,times,self.export)
        self.assertEqual(observation['state'],'operator-game-instance-unconfirmed')
        self.assertNotIn('phaseObservationsV1', observation)
        self.assertEqual(note['reportedResponses'], self.note['responses'])
        with self.assertRaisesRegex(ValueError, 'sameGameInstance'):
            self.load({k:v for k,v in partial.items() if k!='sameGameInstance'})

    def test_unrecorded_action_time_preserves_symptoms_but_never_joins_retained_edge(self):
        for missing in (('overlayOpen','overlayClose','exportRequested'), OPERATOR_TIMES, ('returnPress',)):
            with self.subTest(missing=missing):
                partial = copy.deepcopy(self.note)
                partial['times'].update(dict.fromkeys(missing))
                note, times = self.load(partial)
                self.assertEqual(note['missingOperatorClockFieldsV1'], list(missing))
                self.assertEqual(note['reportedClockTiesV1'], [])
                observation = operator_observation(note, times, self.export)
                self.assertEqual(observation['state'], 'complete-operator-observations')
                self.assertEqual(observation['reportedSymptoms'],
                                 ['ymcc-did-not-respond-in-overlay','game-responded-in-overlay'])
                if 'returnPress' in missing:
                    self.assertIsNone(observation['phaseObservationsV1']['rows'][-1]['reportedPressLocal'])
                self.assertEqual(operator_cycle_state(note, times, self.export, self.window),
                                 'operator-clock-incomplete-no-retained-cycle-join')
                other = dict(self.export, zipSha256='c'*64)
                self.assertNotIn('phaseObservationsV1', operator_observation(note, times, other))
        reversed_clock = copy.deepcopy(self.note)
        reversed_clock['times'].update(overlayOpen=None, overlayClose='2026-12-08T12:20:24+08:00')
        with self.assertRaisesRegex(ValueError, 'go backwards'):
            self.load(reversed_clock)
        too_late = copy.deepcopy(self.note)
        too_late['times'].update(overlayOpen=None, exportRequested='2026-12-08T12:20:45+08:00')
        note,times=self.load(too_late)
        self.assertEqual(operator_observation(note,times,self.export)['state'],
                         'operator-export-request-after-manifest-stamp')

    def test_operator_symptoms_are_retained_without_worker_or_log_join(self):
        note, times = self.load()
        independent = operator_observation(note, times, self.export)
        self.assertEqual(independent['state'], 'complete-operator-observations')
        self.assertEqual(independent['reportedSymptoms'],
                         ['ymcc-did-not-respond-in-overlay', 'game-responded-in-overlay'])
        self.assertEqual(operator_retained_join(times, None), 'awaiting-qualified-retained-edge')
        missing = dict(self.window, state='worker-decision-not-retained')
        self.assertEqual(operator_retained_join(times, missing), 'anchors-retained-worker-unobserved')
        self.assertEqual(operator_cycle_state(note, times, self.export, missing),
                         'retained-anchors-and-complete-operator-observations-worker-unobserved')
        self.assertEqual(operator_retained_join(times, dict(missing, state='multiple-edges-touch-window')),
                         'awaiting-qualified-retained-edge')
        unrelated = dict(missing, candidate=dict(missing['candidate'], overlayTimeLocal='2026-12-08T12:20:29'))
        self.assertEqual(operator_retained_join(times, unrelated), 'retained-anchors-outside-operator-overlay-interval')

    def test_independent_summary_does_not_qualify_unbound_or_incomplete_note(self):
        note, times = self.load()
        wrong_zip = operator_observation(note, times, dict(self.export, zipSha256='c'*64))
        self.assertEqual(wrong_zip['state'], 'field-zip-sha-mismatch')
        self.assertNotIn('reportedSymptoms', wrong_zip)
        incomplete = copy.deepcopy(note)
        incomplete['reportedResponses']['returnGame'] = 'unknown'
        self.assertEqual(operator_observation(incomplete, times, self.export)['state'], 'operator-observation-incomplete')
        self.assertNotIn('reportedSymptoms', operator_observation(incomplete, times, self.export))

    def test_partial_phases_keep_symptoms_without_qualifying_a_cycle(self):
        note, times = self.load()
        for unknown, expected, press in (
                ('returnGame', ['ymcc-did-not-respond-in-overlay', 'game-responded-in-overlay'], 'returnPress'),
                ('overlayGame', ['ymcc-did-not-respond-in-overlay', 'game-did-not-respond-after-close'], 'overlayPress')):
            with self.subTest(unknown=unknown):
                partial = copy.deepcopy(note)
                partial['reportedResponses']['returnGame'] = 'no-response'
                partial['reportedResponses'][unknown] = 'unknown'
                obs = operator_observation(partial, times, self.export)
                self.assertEqual(obs['state'], 'operator-observation-incomplete')
                self.assertNotIn('reportedSymptoms', obs)
                rows = obs['phaseObservationsV1']['rows']
                self.assertEqual([r['symptom'] for r in rows if r['symptom']], expected)
                unobserved, = [r for r in rows if r['response'] == 'unknown']
                self.assertEqual(unobserved['pressField'], press)
                self.assertEqual(unobserved['reportedPressLocal'], partial['reportedTimes'][press])
                self.assertIsNone(unobserved['symptom'])
                self.assertEqual(operator_cycle_state(partial, times, self.export, self.window),
                                 'operator-observation-incomplete')
                for identity in (dict(self.export, zipSha256='c'*64), dict(self.export, runningNativeBuildV1={})):
                    self.assertNotIn('phaseObservationsV1', operator_observation(partial, times, identity))
                partial['reportedResponses']['baselineGame'] = 'unknown'
                self.assertNotIn('phaseObservationsV1', operator_observation(partial, times, self.export))

    def test_receipt_clock_separates_press_close_return_and_missing_time(self):
        _, times = self.load()
        candidate = dict(self.window['candidate'], leaseObservations=[], leaseStageObservations=[],
                         workerExamplesOmitted=2, leaseExamplesOmitted=0, leaseStageExamplesOmitted=0)
        samples = [
            ('12:20:20.999', 'before-baselinePress'),
            ('12:20:25.999', 'between-overlayOpen-and-overlayPress'),
            ('12:20:26', 'same-local-label-as-overlayPress'),
            ('12:20:26.001', 'between-overlayPress-and-overlayClose'),
            ('12:20:29', 'same-local-label-as-overlayClose'),
            ('12:20:31', 'between-overlayClose-and-returnPress'),
            ('12:20:33.001', 'between-returnPress-and-exportRequested'),
            ('12:20:42.001', 'after-exportRequested'),
            (None, 'unqualified-local-time'),
        ]
        candidate['workers'] = [dict(reportedTimeLocal='2026-12-08T' + stamp if stamp else None,
                                     locator={'line': i}) for i, (stamp, _) in enumerate(samples, 1)]
        result = operator_receipt_clock(times, dict(candidate=candidate, leaseStageCoverage={'rowsOverLimit': 1}))
        workers = result['groups']['workers']
        self.assertEqual(workers['examplesOmitted'], 2)
        self.assertEqual(result['leaseStageCoverage']['rowsOverLimit'], 1)
        self.assertEqual(workers['examples'], [dict(locator={'line': i}, relation=expected)
                                              for i, (_, expected) in enumerate(samples, 1)])

    def test_next_evidence_separates_clock_gaps_from_missing_edge(self):
        from check_win5_isolation_field import next_isolation_evidence
        for kind, expected in (
                ('missing', 'review-retained-receipts-with-unjoined-operator-clock'),
                ('collapsed', 'review-retained-receipts-with-collapsed-overlay-clock'),
                ('outside', 'collect-single-timed-cycle-or-resolve-edge-link')):
            with self.subTest(kind=kind):
                raw = copy.deepcopy(self.note)
                if kind == 'missing':
                    raw['times']['overlayClose'] = None
                    raw['conversionV1'] = dict(unjoinedClockLabels={
                        '发出关闭动作时间': dict(rawLabel='12:20', reason='minute-precision-only')})
                elif kind == 'collapsed':
                    raw['times']['overlayOpen'] = raw['times']['overlayPress'] = raw['times']['overlayClose']
                note, times = self.load(raw)
                window = dict(self.window)
                if kind == 'outside':
                    window['candidate'] = dict(window['candidate'], overlayTimeLocal='2026-12-08T12:20:38')
                join = operator_retained_join(times, window)
                decision = next_isolation_evidence(dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                    admissionWindowV1=window, operatorCycleV1=dict(note, retainedOverlayJoinV1=join)))
                self.assertEqual(decision['state'], expected)
                self.assertEqual(decision['retainedWindowState'], window['state'])
                self.assertEqual(decision['highFrequency'], 'keep-off')
                if kind == 'outside':
                    with_bad_rows = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                        admissionWindowV1=window, operatorCycleV1=dict(note, retainedOverlayJoinV1=join),
                        nativeLowParseWarningsV1=[dict(member='native-lifecycle.log.1', archiveEntryOccurrence=0)])
                    review = next_isolation_evidence(with_bad_rows)
                    self.assertEqual(review['state'], 'review-native-low-parse-warnings-before-recapture')
                    self.assertEqual(review['highFrequency'], 'keep-off')
                    self.assertEqual(review['operatorJoinState'], join)
                    self.assertNotIn('detailWindows', review)
                if kind == 'missing':
                    self.assertEqual(decision['missingOperatorClockFieldsV1'], ['overlayClose'])
                    self.assertEqual(decision['reportedUnjoinedClockLabelsV1']['overlayClose']['rawLabel'], '12:20')
                if kind == 'collapsed':
                    self.assertIn(['overlayOpen','overlayPress','overlayClose'], decision['reportedClockTiesV1'])

    def test_unjoined_downstream_review_does_not_use_outside_rows(self):
        from check_win5_isolation_field import next_isolation_evidence
        retained = dict(kind='return-diagnostic', windowRelation='unqualified-time', rows=1,
                        rowsByPhase={'restore-refresh-unverified': 1})
        outside = dict(retained, windowRelation='at-or-after')
        for counts, groups, expected in (
                ({'in-window': 2, 'before': 5}, [retained, outside], True),
                ({'unqualified-time': 1}, [], True),
                ({}, [retained], True),
                ({'before': 5}, [outside], False)):
            with self.subTest(counts=counts, groups=groups):
                window = dict(state='no-edge-in-window', indexedUnlinkedWorkerWindowV1=dict(rowsByRelation=counts),
                              unlinkedLeaseReceiptsV1=dict(groups=groups))
                report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True, admissionWindowV1=window)
                decision = next_isolation_evidence(report)
                self.assertEqual(decision['state'], 'review-unlinked-low-frequency-downstream-before-recapture' if expected
                                 else 'collect-single-timed-cycle-or-resolve-edge-link')
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['physicalOutcomeProven'])
                if expected:
                    self.assertEqual(decision['unlinkedWorkerRowsByRelationV1'], {k:v for k,v in counts.items() if k != 'before'})
                    self.assertEqual(decision['unlinkedLeaseGroupsV1'], [g for g in groups if g != outside])

    def test_worker_virtual_intent_requires_ordered_overlay_evidence(self):
        from check_win5_isolation_field import virtual_off_reproduction_context
        from native_foreground_admission_evidence import local_stamp, operator_worker_evidence
        start = '2026-12-08T12:20:'
        clock = (('overlayOpen', local_stamp(start+'01'), 1_000_000),
                 ('overlayPress', local_stamp(start+'02.250'), 1000),
                 ('overlayClose', local_stamp(start+'03'), 1_000_000))
        def fact(label, enabled):
            return (dict(time=start+label if label else None, reason='unclassified', virtualEnabled=enabled), {})

        note = dict(reportedSettings=dict(virtualController='off'))
        boundary = [fact('01.999999', False), fact('03.500', False), fact('04', True)]
        for records, state, inside, unordered in (
                (boundary, 'operator-off-worker-disabled-timing-unresolved', {}, {'disabled':2}),
                (boundary + [fact('02.250', False)], 'operator-off-and-worker-observed-disabled',
                 {'disabled':1}, {'disabled':2}),
                (boundary + [fact('02', False), fact(None, True)], 'operator-off-worker-enabled-timing-unresolved',
                 {'disabled':1}, {'enabled':1,'disabled':2}),
                (boundary + [fact('02', True)], 'operator-off-but-worker-reported-enabled',
                 {'enabled':1}, {'disabled':2})):
            with self.subTest(state=state):
                _, counts = operator_worker_evidence(records, clock)
                result = virtual_off_reproduction_context(note, counts)
                self.assertEqual(result['state'], state)
                self.assertEqual(result['retainedWorkerFactsWithinOverlay'], inside)
                self.assertEqual(result['retainedWorkerFactsUnorderedAgainstOverlayV1'], unordered)

    def test_frontend_power_context_keeps_unindexed_rows_unknown(self):
        from check_win5_isolation_field import frontend_drop_power_context
        groups = [dict(rowsByReportedPowerGeneration={'3':2,'4':1}, rowsWithoutQualifiedPower=1,
                       rowsBeyondPowerGroupLimit=1)]
        self.assertEqual(frontend_drop_power_context(groups,3), dict(isolationPower='3',sameReportedPower=2,
            differentReportedPower=1,unqualifiedPower=1,unindexedPower=1,
            powerFieldScope='reported-frontend-log-envelope-not-action-origin',actionJoinProven=False))
        self.assertIsNone(frontend_drop_power_context(groups,None))

    def test_detail_overlap_keeps_symptom_windows_independent(self):
        from check_win5_isolation_field import retained_detail_overlap
        overlay, returned = 'overlay-input-leak', 'post-close-input-return'
        for label, undated, expected in (
                ('between-baselinePress-and-overlayOpen', 0, []),
                ('between-overlayPress-and-overlayClose', 0, [overlay]),
                ('same-local-label-as-overlayClose-and-returnPress', 0, [overlay, returned]),
                ('between-returnPress-and-exportRequested', 0, [returned]),
                ('between-baselinePress-and-overlayOpen', 1, [overlay, returned]),
                ('not-classified', 0, [overlay, returned])):
            with self.subTest(label=label, undated=undated):
                member = dict(lane='native-detail', member='native-detail.log.1', archiveEntryOccurrence=0,
                              exportWriterRowsByLocalWindow={'in-window': 1, 'unqualified-time': undated},
                              exportWriterInWindowRowsByOperatorClockV1={label: 1})
                row, = retained_detail_overlap(dict(exportWriterKnown=True, members=[member]), [overlay, returned])
                self.assertEqual(row['possibleOverlapWindows'], expected)

    def test_renderer_entry_context_requires_exact_export_operation(self):
        from check_win5_isolation_field import frontend_detail_export_context, renderer_entry_export_context
        op = dict(id='37-100-1', writerPid=37, writerProcessCreation100ns='92', startedTickMs='100', ordinal='1')
        counts = dict(state='projected', counts=dict(activePass=251, activeReject=0))
        for status, record, bound in (
                ('selected',op,True), ('selected',dict(op, writerProcessCreation100ns='93'),False),
                ('selected',dict(op, ordinal='2'),False), ('ambiguous',op,False)):
            with self.subTest(status=status, record=record):
                common = dict(rendererOverlaySessionEntry=counts, exportOperationEvidence=dict(
                    receiptSelectionStatus=status, record=dict(state='reported-process-operation', reported=record)))
                view = renderer_entry_export_context(common, op)
                self.assertEqual(view['state'], 'bound-export-snapshot' if bound else 'unbound-export-snapshot')
                self.assertEqual(view['counterEvidence'], counts if bound else None)
                self.assertFalse(view['windowCoverageProven'])
                common['frontendDetailCaptureEvidence'] = dict(gateState='reported-on',
                    retainedDetailCoverageState='retained-members-parsed', suppressionCounterState='reported',
                    suppressedRows=0)
                detail = frontend_detail_export_context(common, op)
                self.assertEqual(detail['exportGateState'], 'reported-on')
                self.assertEqual(detail['retainedDetailCoverageState'], 'retained-members-parsed')
                self.assertEqual(detail['suppressedRowsAtExport'], 0 if bound else None)
                self.assertEqual(detail['suppressionCounterState'], 'reported' if bound else 'unbound-export-snapshot')
                self.assertFalse(detail['actionWindowCoverageProven'])
                common['frontendDetailCaptureEvidence']['suppressionCounterState'] = 'invalid'
                self.assertIsNone(frontend_detail_export_context(common, op)['suppressedRowsAtExport'])

    def test_gamepad_action_window_has_independent_key_budget(self):
        from check_win5_isolation_field import action_window
        from log_lane_audit import UiActionLinkEvidence

        start, end, _ = action_window('2026-12-08T12:00:00+08:00', '2026-12-08T12:01:00+08:00')
        evidence = UiActionLinkEvidence()
        evidence.MAX_KEYS = 2
        metadata = dict(containerOnly=False, archiveEntryOccurrence=0)
        writer = dict(writerPid=37, writerProcessCreation100ns='92')
        t = '2026-12-08T12:00:00.001'
        outside = '2026-12-08T12:01:00'

        def action(sequence):
            return dict(action='page-next', uiActionLink=dict(schema=1, session='37:92', sequence=sequence))

        def native(sequence, time):
            return dict(event='gamepad-ui-input-emitted', target='yemancc', pid=37, time=time,
                        writerProcessCreation100ns='92', **action(sequence))

        def frontend(sequence, time, stage):
            return dict(event='frontend-trace', where='gamepad-admission', time=time, writerEnvelopeSchema=1,
                        trace=dict(stage=stage, **action(sequence)), **writer)

        for name, rows in (
            ('native-detail.log', [native(1, outside), native(2, outside), native(3, t), native(4, t), native(5, t)]),
            ('frontend-trace-detail.log.1', [frontend(3, t, 'entry-pass'), frontend(3, t, 'exec-run'),
                                           frontend(4, outside, 'entry-pass'), frontend(4, None, 'exec-run')]),
        ):
            data = b'{}\n' * len(rows)
            evidence.observe(name, list(enumerate(rows, 1)), metadata, raw_member=data,
                             drop_window=(start, end), export_operation=writer)
        report = evidence.window_action_evidence()
        self.assertEqual(report['indexedKeysByAction'], {
            'page-next': {'matched-reported-stages': 1, 'same-key-time-unqualified': 1}})
        self.assertEqual(report['rowsBeyondKeyLimit'], 1)
        self.assertEqual(report['validLinkRowsByLane'], {'native-detail.log': {'in-window': {'native-before-send': 3}},
            'frontend-trace-detail.log': {'in-window': {'entry-pass': 1, 'exec-run': 1},
                                          'unqualified-time': {'exec-run': 1}}})
        self.assertFalse(report['provesActionDelivery'])
        more_undated = [frontend(6, None, 'exec-run'), frontend(7, None, 'exec-run')]
        evidence.observe('frontend-trace-detail.log', list(enumerate(more_undated, 1)), metadata,
                         raw_member=b'{}\n{}\n', drop_window=(start, end), export_operation=writer)
        limited = evidence.window_action_evidence()
        self.assertEqual(limited['undatedRowsBeyondKeyLimit'], 1)
        self.assertEqual(limited['indexedKeysByAction'], {
            'page-next': {'undated-key-index-limited': 1, 'same-key-time-unqualified': 1}})

    def test_window_navigation_completion_requires_exact_uncontested_stages(self):
        from check_win5_isolation_field import action_window
        from log_lane_audit import UiActionLinkEvidence

        start, end, _ = action_window('2026-12-08T12:00:00+08:00', '2026-12-08T12:01:00+08:00')
        evidence = UiActionLinkEvidence()
        writer = dict(writerPid=37, writerProcessCreation100ns='92')
        metadata = dict(containerOnly=False, archiveEntryOccurrence=0)
        stamp = '2026-12-08T12:00:00.001'
        native_rows, frontend_rows = [], []
        stages_by_sequence = {
            1: ('nav-start', 'nav-done'),
            2: ('nav-start', 'nav-done', 'nav-fail'),
            3: ('nav-start', 'nav-done', 'nav-done'),
            4: ('nav-done',),
            5: ('nav-start', 'nav-done'),
            6: ('nav-start', 'nav-done', 'exec-drop'),
            7: ('nav-done', 'nav-start'),
            8: ('nav-start', 'nav-done'),
        }
        for sequence, stages in stages_by_sequence.items():
            action = dict(action='page-next', uiActionLink=dict(schema=1, session='37:92', sequence=sequence))
            if sequence != 5:
                native_rows.append(dict(event='gamepad-ui-input-emitted', target='yemancc', pid=37,
                                        writerProcessCreation100ns='92', time=stamp, **action))
            for stage in stages:
                frontend_rows.append(dict(event='frontend-trace', where='gamepad-admission', time=stamp,
                                          writerEnvelopeSchema=1, trace=dict(stage=stage, **action), **writer))
        rotated = frontend_rows.pop()  # Sequence 8 completes in another member.
        for member, rows in (('native-detail.log', native_rows), ('frontend-trace.log', frontend_rows),
                             ('frontend-trace.log.1', [rotated])):
            evidence.observe(member, list(enumerate(rows, 1)), metadata, raw_member=b'{}\n' * len(rows),
                             drop_window=(start, end), export_operation=writer)
        report = evidence.window_action_evidence()
        self.assertEqual(report['indexedPageNavigationCompletionsByActionV1'], {'page-next': 1})
        self.assertEqual(report['indexedPageNavigationOrderUnqualifiedByActionV1'], {'page-next': 2})
        self.assertEqual(report['residentFrontendPageNavigationPairsByActionV1'], {
            'page-next': {'with-native-before-send': 1, 'without-native-before-send': 1}})
        example, = report['pageNavigationCompletionExamplesV1']
        self.assertEqual((example['action'], example['session'], example['sequence']), ('page-next', '37:92', 1))
        self.assertEqual(example['stageLines'], {
            'native-before-send': dict(member='native-detail.log', archiveEntryOccurrence=0, line=1),
            'nav-start': dict(member='frontend-trace.log', archiveEntryOccurrence=0, line=1),
            'nav-done': dict(member='frontend-trace.log', archiveEntryOccurrence=0, line=2),
        })
        self.assertEqual(report['pageNavigationCompletionExamplesOmittedV1'], 0)
        self.assertFalse(report['provesActionDelivery'])

    def test_gamepad_ipc_failure_context_only_lists_qualified_witnesses(self):
        from check_win5_isolation_field import action_window, gamepad_ipc_failure_context

        start, end, _ = action_window('2026-12-08T12:00:00+08:00', '2026-12-08T12:01:00+08:00')
        writer = dict(writerPid=37, writerProcessCreation100ns='92')
        example = dict(file='native-lifecycle.log', line=1, event='ipc-response-delivery-failed',
                       writerPid='37', writerProcessCreation100ns='92', containerOnly=False,
                       time='2026-12-08T12:00:00.001', failure=dict(message=dict(
                           state='reported-event', reported=dict(eventName='gamepad.ui-input'))))
        evidence = dict(rowsNotListed=11, writerLaneSelectionsV1=dict(reportedExportWriter=writer),
                        observations=[example, dict(example, line=2, file='native-detail.log.1', time=None),
                                      dict(example, line=3, writerProcessCreation100ns='93'),
                                      dict(example, line=4, containerOnly=True),
                                      dict(example, line=5, time='2026-12-08T12:01:00'),
                                      dict(example, line=6, failure=dict(message=dict(state='reported-event',
                                          reported=dict(eventName='lossless.runtime'))))])
        common = dict(nativeIpcFailureEvidence=evidence)
        view = gamepad_ipc_failure_context(common, writer, start, end)
        self.assertEqual([(w['line'], w['lane'], w['windowRelation']) for w in view['witnesses']],
                         [(1, 'low', 'in-window'), (2, 'detail', 'unqualified-time')])
        self.assertEqual(view['allIpcRowsNotListed'], 11)
        self.assertFalse(view['provesActionDelivery'])
        self.assertEqual(gamepad_ipc_failure_context(common, dict(writer, writerPid=38), start, end)['state'],
                         'audit-writer-unverified')

    def test_frontend_delivery_export_context_requires_exact_receipt(self):
        from check_win5_isolation_field import frontend_delivery_export_context

        op = dict(id='37-100-1', writerPid=37, writerProcessCreation100ns='92', startedTickMs='100', ordinal='1')
        selection = dict(receiptSelectionStatus='selected',
                         record=dict(state='reported-process-operation', reported=op))
        common = dict(exportOperationEvidence=selection)
        channel = dict(channel='gamepad-admission', sourceMatches=1, countsObjectPresent=True,
                       counts={'response-timeout': 2}, capacityRejectedRequests=1)
        receipt = dict(rendererDiagnosticDeliveryEvidence=dict(schema=1, status='projected',
            scope='renderer-reported-counters;not-native-write-proof', failureCount=3, channels=[channel]))
        view = frontend_delivery_export_context(common, receipt, op)
        self.assertEqual(view['state'], 'bound-export-snapshot')
        evidence = view['counterEvidence']
        self.assertEqual(evidence['state'], 'partial-counters')
        self.assertEqual(evidence['nativeWriteOutcome'], 'UNKNOWN')
        self.assertEqual(evidence['nonzeroCountersByChannel'],
                         {'gamepad-admission': {'response-timeout': 2, 'capacityRejectedRequests': 1}})
        self.assertFalse(view['actionWindowCoverageProven'])
        self.assertFalse(view['provesActionDelivery'])
        self.assertEqual(frontend_delivery_export_context(common, {}, op)['counterEvidence']['state'],
                         'not-reported')
        self.assertIsNone(frontend_delivery_export_context(common, receipt, dict(op, ordinal='2'))['counterEvidence'])
        selection['receiptSelectionStatus'] = 'ambiguous'
        self.assertIsNone(frontend_delivery_export_context(common, receipt, op)['counterEvidence'])

    def test_gate_export_snapshot_requires_exact_operation_and_counter_writer(self):
        from check_win5_isolation_field import gamepad_ui_gate_export_context
        from log_lane_audit import gamepad_ui_gate_evidence_record

        op = dict(id='37-100-1', writerPid=37, writerProcessCreation100ns='92', startedTickMs='100', ordinal='1')
        counts = {gate: dict(calls=7, nonzeroButtons=2, changedButtons=3)
                  for gate in ('radial-owner', 'ui-ineligible', 'ui-eligible')}
        snapshot = dict(schema=1, writerPid=37, writerProcessCreation100ns='92',
                        detailedEnabledAtExport=False, counters=counts)
        for status, record, availability, expected in (
                ('selected', op, {'gamepadUiGateEvidence': snapshot}, 'bound-process-lifetime-snapshot'),
                ('selected', op, {'gamepadUiGateEvidence': dict(snapshot, writerProcessCreation100ns='93')}, 'writer-mismatch'),
                ('selected', op, {'gamepadUiGateEvidence': dict(snapshot, writerPid=38)}, 'writer-mismatch'),
                ('selected', op, {'gamepadUiGateEvidence': dict(snapshot, writerProcessCreation100ns=None)}, 'writer-birth-unreported'),
                ('selected', op, {'gamepadUiGateEvidence': dict(snapshot, counters={})}, 'invalid-fields'),
                ('selected', op, {}, 'missing'),
                ('ambiguous', op, {'gamepadUiGateEvidence': snapshot}, 'unbound-export-snapshot'),
                ('selected', dict(op, ordinal='2'), {'gamepadUiGateEvidence': snapshot}, 'unbound-export-snapshot')):
            with self.subTest(expected=expected, status=status, availability=availability):
                common = dict(gamepadUiGateEvidence=gamepad_ui_gate_evidence_record(availability),
                              exportOperationEvidence=dict(receiptSelectionStatus=status,
                                  record=dict(state='reported-process-operation', reported=record)))
                view = gamepad_ui_gate_export_context(common, op)
                bound = expected == 'bound-process-lifetime-snapshot'
                self.assertEqual(view['state'], expected)
                self.assertEqual(view['counters'], counts if bound else None)
                self.assertIs(view['detailedEnabledAtExport'], False if bound else None)
                self.assertFalse(view['actionWindowCoverageProven'])
                self.assertFalse(view['provesActionDelivery'])

    def test_incomplete_low_frequency_index_is_not_a_missing_event(self):
        from check_win5_isolation_field import next_isolation_evidence
        from native_foreground_admission_evidence import admission_local_window
        start, end, _ = action_window('2026-12-08T12:20:20+08:00', '2026-12-08T12:20:42+08:00')
        for state, counts in (
                ('export-writer-unresolved', {}),
                ('ambiguous-native-low-members', {'duplicateLowMembers':True}),
                ('join-budget-exceeded', {'rowLimit':100,'rowsOverLimit':7}),
                ('byte-location-unresolved', {'rowsWithoutByteLocator':3})):
            with self.subTest(state=state):
                window = admission_local_window(dict(state=state, **counts), start, end)
                self.assertNotIn('candidate', window)
                result = next_isolation_evidence(dict(fieldIdentity=self.export,
                    archiveReadCoverageComplete=(state != 'ambiguous-native-low-members'), admissionWindowV1=window))
                self.assertEqual(result['state'], 'resolve-low-frequency-admission-index-before-recapture')
                self.assertEqual(result['retainedWindowState'], state)
                self.assertEqual(result['indexCoverageV1'], counts)
                self.assertEqual(result['highFrequency'], 'keep-off')
                self.assertFalse(result['physicalOutcomeProven'])

    def test_next_evidence_names_operator_prerequisites_without_hiding_low_lane(self):
        from check_win5_isolation_field import next_isolation_evidence
        for state, expected in (
                ('field-zip-sha-mismatch','bind-note-to-original-zip'),
                ('operator-game-instance-unconfirmed','confirm-same-game-instance'),
                ('operator-reports-game-instance-changed','observe-one-game-instance'),
                ('operator-export-request-after-manifest-stamp','reconcile-note-and-export-clock'),
                ('ordinary-isolation-not-confirmed-on-by-operator','confirm-ordinary-isolation-setting'),
                ('no-positive-operator-baseline','observe-game-response-before-opening-overlay')):
            with self.subTest(state=state):
                report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                              operatorCycleV1=dict(operatorObservationV1=dict(state=state),
                                                   retainedOverlayJoinV1='not-evaluated'))
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], 'resolve-operator-observation-prerequisite')
                self.assertEqual(choice['operatorObservationPrerequisiteV1'], dict(state=state,nextCheck=expected))
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
                report['admissionWindowV1'] = dict(unlinkedUiRequestsV1=dict(rowsByRelation={'in-window':1}))
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], 'review-unlinked-low-frequency-ui-request-before-recapture')
                self.assertEqual(choice['operatorObservationPrerequisiteV1']['nextCheck'], expected)

    def test_unlinked_ui_review_keeps_independent_downstream_and_ignores_outside_ui(self):
        from check_win5_isolation_field import next_isolation_evidence
        for relation in ('in-window', 'unqualified-time', 'outside-window'):
            with self.subTest(relation=relation):
                window = dict(state='unlinked-ui-request-in-window' if relation == 'in-window' else
                              'unlinked-ui-request-time-unqualified' if relation == 'unqualified-time' else
                              'no-edge-in-window',
                              unlinkedUiRequestsV1=dict(rowsByRelation={relation:2}),
                              indexedUnlinkedWorkerWindowV1=dict(rowsByRelation={'in-window':1}))
                decision = next_isolation_evidence(dict(fieldIdentity=self.export,
                    archiveReadCoverageComplete=True, admissionWindowV1=window))
                if relation == 'outside-window':
                    self.assertEqual(decision['state'], 'review-unlinked-low-frequency-downstream-before-recapture')
                    self.assertNotIn('unlinkedUiRowsByRelationV1',decision)
                else:
                    self.assertEqual(decision['state'], 'review-unlinked-low-frequency-ui-request-before-recapture')
                    self.assertEqual(decision['unlinkedUiRowsByRelationV1'], {relation:2})
                self.assertEqual(decision['unlinkedWorkerRowsByRelationV1'], {'in-window':1})
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['physicalOutcomeProven'])

    def test_main_window_guidance_does_not_override_low_receipts_or_infer_overlay_absence(self):
        from check_win5_isolation_field import next_isolation_evidence
        member = dict(member='native-lifecycle.log', archiveEntryOccurrence=0, lane='native-low',
                      mainWindowSelectionContextV1=dict(rows=1, examples=[dict(line=2)], examplesOmitted=0))
        base = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                    admissionWindowV1=dict(state='no-edge-in-window'),
                    isolationWindowLanePresenceV1=dict(exportWriterKnown=True, members=[member]))
        choice = next_isolation_evidence(base)
        self.assertEqual(choice['state'], 'verify-game-overlay-entry-before-recapture')
        self.assertEqual(choice['highFrequency'], 'keep-off')
        view = choice['mainWindowSelectionReviewV1']
        self.assertFalse(view['provesOverlayAbsent'] or choice['physicalOutcomeProven'])
        self.assertEqual(view['members'][0]['examples'], [dict(line=2)])
        for patch, expected in (
                (dict(archiveReadCoverageComplete=False), 'resolve-export-window-or-read-coverage'),
                (dict(admissionWindowV1=dict(state='both-action-anchors-not-in-window')),
                 'collect-single-timed-cycle-or-resolve-edge-link'),
                (dict(admissionWindowV1=dict(state='no-edge-in-window',
                      indexedUnlinkedWorkerWindowV1=dict(rowsByRelation={'in-window': 1}))),
                 'review-unlinked-low-frequency-downstream-before-recapture'),
                (dict(isolationWindowLanePresenceV1=dict(exportWriterKnown=False, members=[member])),
                 'collect-single-timed-cycle-or-resolve-edge-link')):
            with self.subTest(expected=expected):
                decision = next_isolation_evidence(dict(base, **patch))
                self.assertEqual(decision['state'], expected)
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertNotIn('mainWindowSelectionReviewV1', decision)

    def test_unjoined_frontend_low_context_does_not_attribute_a_press(self):
        from check_win5_isolation_field import next_isolation_evidence

        symptom = dict(symptom='ymcc-did-not-respond-in-overlay')
        low = dict(memberLane='frontend-trace.log', windowRelation='in-window', rows=2)
        undated = dict(low, windowRelation='unqualified-time', rows=3)
        detail = dict(low, memberLane='frontend-trace-detail.log', rows=9)
        outside = dict(low, windowRelation='out-of-window', rows=8)
        cycle = dict(retainedOverlayJoinV1='not-evaluated', operatorObservationV1=dict(
            phaseObservationsV1=dict(rows=[symptom])))
        report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True, operatorCycleV1=cycle,
                      frontendDropWindowV1=dict(groups=[low, detail], unlinkedGroupsV1=[undated, outside]))
        decision = next_isolation_evidence(report)
        context = decision['unjoinedFrontendLowDropReviewV1']
        self.assertEqual(decision['state'], 'review-existing-frontend-low-evidence-before-recapture')
        self.assertEqual(context['retainedRowsByLinkState'], {'valid-link': 2, 'no-qualified-link': 3})
        self.assertEqual(decision['highFrequency'], 'keep-off')
        self.assertFalse(decision['physicalOutcomeProven'])
        self.assertNotIn('detailWindows', decision)
        self.assertNotIn('ymccOverlayInputReviewV1', decision)

        native = next_isolation_evidence(dict(report, admissionWindowV1=dict(
            unlinkedUiRequestsV1=dict(rowsByRelation={'in-window': 1}))))
        self.assertEqual(native['state'], 'review-unlinked-low-frequency-ui-request-before-recapture')
        self.assertEqual(native['unjoinedFrontendLowDropReviewV1'], context)

        cycle.update(retainedOverlayJoinV1='operator-clock-incomplete-no-retained-cycle-join',
                     missingOperatorClockFieldsV1=['overlayPress'])
        incomplete = next_isolation_evidence(report)
        self.assertEqual(incomplete['state'], 'review-retained-receipts-with-unjoined-operator-clock')
        self.assertEqual(incomplete['unjoinedFrontendLowDropReviewV1'], context)
        cycle['retainedOverlayJoinV1'] = 'not-evaluated'

        report['frontendDropWindowV1'] = dict(groups=[detail, outside])
        self.assertNotIn('unjoinedFrontendLowDropReviewV1', next_isolation_evidence(report))
        for coverage, gap in (
                ({'state': 'no-root-frontend-low-member'}, 'no-root-frontend-low-member'),
                ({'state': 'root-members-uninspected'}, 'root-members-uninspected'),
                ({'state': 'retained-members-parsed', 'duplicateRootMembers': {'occurrences': 2}},
                 'duplicate-root-members')):
            with self.subTest(frontend_retention_gap=gap):
                choice = next_isolation_evidence(dict(report, frontendLowParseCoverageV1=coverage))
                review = choice['unjoinedFrontendLowDropReviewV1']
                self.assertEqual(review['lowRetentionGapV1'], gap)
                self.assertEqual(review['retainedRowsByLinkState'], {'valid-link': 0, 'no-qualified-link': 0})
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertEqual(choice['state'], 'verify-frontend-low-retention-before-recapture')
        complete = next_isolation_evidence(dict(report,
            frontendLowParseCoverageV1={'state': 'retained-members-parsed'}))
        self.assertNotIn('unjoinedFrontendLowDropReviewV1', complete)
        report['frontendDropWindowV1']['lowDedupGroupsV1'] = [low, detail, outside]
        dedup = next_isolation_evidence(report)
        self.assertEqual(dedup['state'], 'review-existing-low-gamepad-dedup-before-recapture')
        self.assertEqual(dedup['overlayLowDedupReviewV1']['groups'], [low])
        self.assertFalse(dedup['overlayLowDedupReviewV1']['provesPriorDispatch'])
        self.assertEqual(dedup['highFrequency'], 'keep-off')
        for phase, relevant in (
                ('between-baselinePress-and-overlayOpen', False),
                ('between-overlayClose-and-returnPress', False),
                ('between-overlayOpen-and-overlayPress', True),
                ('same-local-label-as-overlayClose-and-returnPress', True),
                (None, True)):
            with self.subTest(frontend_operator_phase=phase):
                timed = dict(low, operatorClockRelation=phase)
                stage_report = dict(report, frontendDropWindowV1=dict(operatorClockCompared=True,
                    groups=[timed], unlinkedGroupsV1=[timed], lowDedupGroupsV1=[timed]))
                choice = next_isolation_evidence(stage_report)
                self.assertEqual('unjoinedFrontendLowDropReviewV1' in choice, relevant)
                self.assertEqual('overlayLowDedupReviewV1' in choice, relevant)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                if relevant:
                    self.assertEqual(choice['unjoinedFrontendLowDropReviewV1']['retainedRowsByLinkState'],
                                     {'valid-link': 2, 'no-qualified-link': 2})
                    self.assertEqual(choice['overlayLowDedupReviewV1']['groups'], [timed])
        report['frontendLowParseWarningsV1'] = [{'member': 'frontend-trace.log.1'}]
        warnings = next_isolation_evidence(report)['unjoinedFrontendLowDropReviewV1']
        self.assertTrue(warnings['lowParseWarningsPresent'])
        self.assertEqual(warnings['retainedRowsByLinkState'], {'valid-link': 0, 'no-qualified-link': 0})
        cycle['operatorObservationV1'] = dict(state='field-zip-sha-mismatch')
        self.assertNotIn('unjoinedFrontendLowDropReviewV1', next_isolation_evidence(report))

    def test_identity_decision_distinguishes_archive_writer_and_build(self):
        from check_win5_isolation_field import next_isolation_evidence

        for identity, expected in (
                (dict(state='archive-changed-during-identity'), 'verify-original-archive-before-build-decision'),
                (dict(state='manifest-missing'), 'verify-original-archive-before-build-decision'),
                (dict(state='matching-digest-writer-unqualified'), 'verify-export-writer-before-build-decision'),
                (dict(state='matching-export-time-disk-exe', runningNativeBuildV1=dict(state='availability-unreadable')),
                 'verify-export-writer-before-build-decision'),
                (dict(state='native-digest-mismatch'), 'collect-qualified-running-build'),
                (dict(state='matching-export-time-disk-exe', runningNativeBuildV1=dict(state='running-marker-mismatch')),
                 'collect-qualified-running-build')):
            with self.subTest(identity=identity):
                result = next_isolation_evidence(dict(fieldIdentity=identity))
                self.assertEqual(result['state'], expected)
                self.assertEqual(result['highFrequency'], 'keep-off')
                self.assertFalse(result['physicalOutcomeProven'])

    def test_ordinary_capture_gate_preflight_uses_manifest_without_assuming_window_coverage(self):
        from check_win5_isolation_field import _identity_only_result

        for exported, setup in (
                ('on', 'turn-detail-off-before-ordinary-capture'),
                ('off', 'keep-detail-off-during-ordinary-capture'),
                ('conflicting', 'verify-detail-off-before-ordinary-capture'),
                ('incomplete', 'verify-detail-off-before-ordinary-capture'),
                (None, 'verify-detail-off-before-ordinary-capture')):
            for running_state in ('running-marker-mismatch', 'matching-same-writer-executing-marker'):
                with self.subTest(exported=exported, running=running_state):
                    identity = dict(runningNativeBuildV1=dict(state=running_state))
                    if exported is not None:
                        identity['exportVirtualDetail'] = dict(state=exported)
                    report = _identity_only_result(dict(fieldIdentity=identity), None)
                    decision = report['nextEvidenceDecisionV1']
                    self.assertEqual(decision['highFrequency'], 'keep-off')
                    self.assertEqual(decision['ordinaryCaptureGatePreflightV1'], dict(
                        exportTimeSetting=exported or 'unreported', setup=setup, continuousGateProven=False))
                    self.assertEqual(decision['state'], 'collect-qualified-running-build' if
                                     running_state == 'running-marker-mismatch' else
                                     'collect-or-verify-device-local-action-window')

    def test_rtss_field_snapshot_requires_identity_and_unique_root_member(self):
        from check_win5_isolation_field import check_rtss_frame_limit
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_SCOPE
        import warnings

        folder = self.path.parent
        build = 'd' * 64
        marker = NATIVE_BUILD_MARKER + build
        native = '\0'.join((marker, 'frameLimitReplyCacheV1', 'latestFrameLimitReply', '')).encode()
        package, receipt, field = (folder / name for name in ('RTSS-PACKAGE.zip', 'RTSS-RECEIPT.json', 'RTSS-FIXTURE.zip'))
        with zipfile.ZipFile(package, 'w') as z:
            z.writestr('YeManCC/YeManCC.exe', native)
        native_sha = hashlib.sha256(native).hexdigest()
        receipt.write_text(json.dumps(dict(nativeBuildId=build, nativeSha256=native_sha,
                                          zipSha256=hashlib.sha256(package.read_bytes()).hexdigest())), encoding='utf-8')
        source = Path(__file__).resolve().parents[1] / 'native' / 'main.cpp'
        op = dict(schema=1, id='37-400-1', writerPid=37, writerProcessCreation100ns='10', ordinal='1',
                  startedTickMs='400', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        reply = dict(stage='profile-reload', ok=True, observedAtMonotonicMs=100,
                     profileReloadRequest='frame-limit-explicit', requestedFrameLimitFps=80, profileDispatchCompleted=True)
        snapshot = dict(schemaVersion=2, pathSource='existing-validated-directory-cache', files=[],
                        status='directory-unregistered', discoveryPerformed=False, configurationWrites=False,
                        sdkCalls=False, activeProcessMatchChecked=False, frameLimitReplyCacheV1=1,
                        evidenceScope='export-time-file-handle-bytes;not-live-RTSS-readback-or-atomic-session',
                        nativeReplyScope='last-reply-per-stage-this-ymcc-process;not-one-switch', nativeReplies=[reply])
        for case, state, selection in (
                ('positive', 'rtss-snapshot-reviewed', 'selected'),
                ('dispatch-failed', 'rtss-snapshot-reviewed', 'selected'),
                ('missing-slot', 'rtss-reply-cache-inconsistent', 'selected'),
                ('disagreeing-slots', 'rtss-reply-cache-inconsistent', 'selected'),
                ('missing-profile-stage', 'rtss-reply-cache-inconsistent', 'selected'),
                ('older-profile-stage', 'rtss-reply-cache-inconsistent', 'selected'),
                ('invalid-dedicated-slot', 'rtss-reply-cache-unverified', 'selected'),
                ('duplicate-profile-stage', 'rtss-reply-cache-unverified', 'selected'),
                ('duplicate-stage-no-slot', 'rtss-reply-cache-unverified', 'selected'),
                ('malformed-profile-no-slot', 'rtss-reply-cache-unverified', 'selected'),
                ('malformed-profile-with-slot', 'rtss-reply-cache-unverified', 'selected'),
                ('wrong-reply-scope-no-slot', 'rtss-reply-cache-unverified', 'selected'),
                ('empty-cache-no-slot', 'rtss-snapshot-reviewed', 'selected'),
                ('ordinary-no-dedicated-slot', 'rtss-snapshot-reviewed', 'selected'),
                ('same-tick-ordinary-stage', 'rtss-snapshot-reviewed', 'selected'),
                ('missing-member', 'rtss-snapshot-unavailable', 'missing'),
                ('not-saved', 'rtss-snapshot-not-saved', 'missing'),
                ('conflicting-save', 'rtss-snapshot-save-claim-conflict', 'selected'),
                ('missing-claim', 'rtss-snapshot-save-unverified', 'selected'),
                ('invalid-claim', 'rtss-snapshot-save-unverified', 'selected'),
                ('duplicate', 'rtss-snapshot-unavailable', 'ambiguous-repeated-entry'),
                ('bad-envelope', 'rtss-snapshot-unverified', 'selected'),
                ('wrong-marker', 'field-build-unqualified', None)):
            with self.subTest(case=case):
                running = dict(schemaVersion=1, markerKnown=True, evidenceScope=RUNNING_NATIVE_SCOPE,
                               compiledMarker=NATIVE_BUILD_MARKER + 'e' * 64 if case == 'wrong-marker' else marker,
                               writerPid=37, writerProcessCreation100ns='10')
                with zipfile.ZipFile(field, 'w') as z:
                    z.writestr('YeManCC-export-manifest.txt', f'processId=37\nnativeSha256={native_sha}\nexportOperation={json.dumps(op)}\n')
                    availability = dict(exportOperation=op, runningNativeBuild=running)
                    if case != 'missing-claim':
                        availability['rtssConfigurationEvidence'] = dict(file='rtss-config-export.json',
                            saved=1 if case == 'invalid-claim' else case not in ('not-saved', 'conflicting-save'))
                    z.writestr('log-export-availability.json', json.dumps(availability))
                    if case == 'positive':
                        z.writestr('game-target.json', json.dumps(dict(pid=351, processCreated='134415501022405305',
                                                                      valid=True, observationState='complete')))
                        z.writestr('monitor-export-state.json', json.dumps(dict(schemaVersion=2,
                            evidenceScope='bounded-export-metadata-only-raw-snapshots-in-detailed-log',
                            hardwareProbes=False, newCollectionDemand=False, historicalSamplesIncluded=False,
                            rawSnapshotIncluded=False, cacheAgeMs=250,
                            snapshot=dict(fpsPresent=True, fpsBytes=18, fpsActive=True))))
                    if case not in ('missing-member', 'not-saved'):
                        body = {} if case == 'bad-envelope' else snapshot if case == 'missing-slot' else dict(
                            snapshot, latestFrameLimitReply=(dict(reply, requestedFrameLimitFps=60)
                                                               if case == 'disagreeing-slots' else reply))
                        if case == 'missing-profile-stage':
                            body['nativeReplies'] = []
                        elif case == 'invalid-dedicated-slot':
                            body['latestFrameLimitReply'] = None
                            body['nativeReplies'] = [dict(stage='profile-reload', ok=True,
                                observedAtMonotonicMs=100, profileReloadRequest='profile-only')]
                        elif case == 'dispatch-failed':
                            failed = dict(reply, ok=False, profileDispatchCompleted=False)
                            body.update(nativeReplies=[failed], latestFrameLimitReply=failed)
                        elif case == 'duplicate-profile-stage':
                            body['nativeReplies'] = [reply, reply]
                        elif case == 'duplicate-stage-no-slot':
                            body.pop('latestFrameLimitReply')
                            body['nativeReplies'] = [reply, reply]
                        elif case in ('malformed-profile-no-slot', 'malformed-profile-with-slot'):
                            if case == 'malformed-profile-no-slot':
                                body.pop('latestFrameLimitReply')
                            body['nativeReplies'] = [dict(stage='profile-reload', ok=True,
                                observedAtMonotonicMs=100, profileReloadRequest='profile-only',
                                profileDispatchCompleted='true')]
                        elif case == 'wrong-reply-scope-no-slot':
                            body.pop('latestFrameLimitReply')
                            body['nativeReplyScope'] = 'unknown'
                        elif case == 'empty-cache-no-slot':
                            body.pop('latestFrameLimitReply')
                            body['nativeReplies'] = []
                        elif case == 'ordinary-no-dedicated-slot':
                            body.pop('latestFrameLimitReply')
                            body['nativeReplies'] = [dict(stage='profile-reload', ok=True,
                                observedAtMonotonicMs=100, profileReloadRequest='profile-only')]
                        elif case in ('older-profile-stage', 'same-tick-ordinary-stage'):
                            body['nativeReplies'] = [dict(stage='profile-reload', ok=True,
                                observedAtMonotonicMs=99 if case == 'older-profile-stage' else 100,
                                profileReloadRequest='profile-only')]
                        z.writestr('rtss-config-export.json', json.dumps(body))
                        if case == 'duplicate':
                            with warnings.catch_warnings():
                                warnings.simplefilter('ignore', UserWarning)
                                z.writestr('rtss-config-export.json', json.dumps(body))
                result = check_rtss_frame_limit(package, receipt, field, source)
                self.assertEqual(result['state'], state)
                self.assertEqual(result.get('rtssSnapshotSelectionState'), selection)
                self.assertEqual(result.get('rtssSnapshotSaveStateV1'), {
                    'wrong-marker': None, 'missing-claim': 'not-reported', 'invalid-claim': 'unverified',
                    'not-saved': 'reported-not-saved', 'conflicting-save': 'reported-not-saved',
                }.get(case, 'reported-saved'))
                self.assertEqual(result['highFrequency'], 'keep-off')
                self.assertEqual(result['effectiveLimit'], 'not-verified')
                evidence = result.get('rtssFrameLimitEvidence')
                if case == 'positive':
                    fps = result['rtssMonitorFpsContextV1']
                    self.assertEqual(evidence['exportGameTargetContextV1'],
                                     dict(pid=351, processCreated='134415501022405305', frameLimitActionBinding='unestablished'))
                    self.assertEqual((fps['state'], fps['reportedCacheAgeMs'], fps['frameLimitActionBinding']),
                                     ('payload-present', 250, 'unestablished'))
                if case in ('positive', 'same-tick-ordinary-stage'):
                    self.assertEqual(evidence['dedicatedDispatch'], 'reported-completed')
                    self.assertEqual(evidence['latestDedicatedReply']['requestedFrameLimitFps'], 80)
                    boundary = evidence['frameLimitReplyExportStartV1']
                    self.assertEqual((boundary['state'], boundary['exportStartTickMinusReplyTickMs']),
                                     ('before-export-start', 300))
                    self.assertEqual(result['nextCheck'], 'collect-same-scene-frame-limit-observation')
                    self.assertIn('actual-power-source', result['requiredObservations'])
                elif case == 'dispatch-failed':
                    self.assertEqual(evidence['dedicatedDispatch'], 'reported-not-completed')
                    self.assertEqual(result['nextCheck'], 'review-dedicated-dispatch-failure')
                elif state == 'rtss-reply-cache-inconsistent':
                    self.assertEqual(evidence['dedicatedDispatch'], 'not-observed')
                    self.assertEqual(evidence['frameLimitReplySlotV1']['consistency'],
                                     {'missing-slot': 'typed-stage-without-required-dedicated-slot',
                                      'disagreeing-slots': 'typed-stage-and-dedicated-slot-disagree',
                                      'missing-profile-stage': 'dedicated-slot-without-profile-stage',
                                      'older-profile-stage': 'dedicated-slot-newer-than-profile-stage'}[case])
                    self.assertEqual(result['nextCheck'], 'review-original-rtss-reply-cache-before-recapture')
                    self.assertNotIn('latestDedicatedReply', evidence)
                elif case == 'bad-envelope':
                    self.assertEqual(evidence['exportState'], 'unverified-envelope')
                elif state == 'rtss-reply-cache-unverified':
                    self.assertEqual(evidence['dedicatedDispatch'], 'not-observed')
                    self.assertEqual(evidence['frameLimitReplySlotV1']['state'],
                                     'absent' if case.endswith('-no-slot') else 'present-unverified')
                    self.assertNotIn('consistency', evidence['frameLimitReplySlotV1'])
                    self.assertEqual(result['nextCheck'], 'review-original-rtss-reply-cache-before-recapture')
                    self.assertNotIn('latestDedicatedReply', evidence)
                elif case in ('ordinary-no-dedicated-slot', 'empty-cache-no-slot'):
                    self.assertEqual(evidence['frameLimitReplySlotV1']['state'], 'absent')
                    self.assertEqual(result['nextCheck'], 'collect-ordinary-export-after-explicit-frame-limit-change')
                else:
                    self.assertIsNone(evidence)

    def test_field_zip_checks_build_then_projects_real_low_lane_rows(self):
        from check_win5_isolation_field import check_field_identity, check_source_discovery
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_SCOPE

        folder = self.path.parent
        build = 'd' * 64
        marker = NATIVE_BUILD_MARKER + build
        native = '\0'.join((marker, 'native-foreground-admission', 'overlay-edge', 'worker-decision',
                            'nativeSourceDiscoveryCompleteV1', 'helperTerminalPollPathV1',
                            'return-continuation-queue', 'return-continuation-work-entry',
                            'previousHelperAttemptId', 'returnContinuationObservedTick', 'queueSubmission', '')).encode()
        digest = lambda data: hashlib.sha256(data).hexdigest()
        package = folder / 'YeManCC.zip'
        with zipfile.ZipFile(package, 'w') as z:
            z.writestr('YeManCC/YeManCC.exe', native)
        (folder / 'DELIVERY-VERIFIED.json').write_text(json.dumps(dict(nativeBuildId=build,
            nativeSha256=digest(native), zipSha256=digest(package.read_bytes()))), encoding='utf-8')
        source = Path(__file__).resolve().parents[1] / 'native' / 'main.cpp'
        archive = folder / 'SYNTHETIC-NEVER-FIELD.zip'
        op = dict(schema=1, id='37-400-1', writerPid=37, writerProcessCreation100ns='10', ordinal='1',
                  startedTickMs='400', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        low = dict(event='ipc-response-gamepad-main-target-unavailable', pid=37, writerProcessCreation100ns='10',
                   time='2026-12-08T12:20:26.000', childId=0, command='', messageKind='event', requestId=None,
                   requestIdPresent=False, eventNamePresent=True, eventNameOmitted=False, eventName='gamepad.ui-input')
        writer = dict(attemptId='refresh-37-1', jobName=r'Local\YMCC.Native.Refresh.refresh-37-1',
                      parentPid=37, childPid=38, phase='created-in-exact-job', reserved=True,
                      settled=False, writerFence='inherited-exclusive-owner-file-v1')
        config = dict(event='native-foreground-isolation', pid=37, writerProcessCreation100ns='10',
                      time='2026-12-08T12:19:00.000', powerGeneration=4, edge=35, sourceRoot='source',
                      configurationReturned=True, phase='config-returned')
        isolation_writer = dict(writer,attemptId='refresh-37-0',jobName=r'Local\YMCC.Native.Refresh.refresh-37-0',childPid=36)
        config.update(cycleForRestore=False,helperPending=True,helperExitCode=259,
                      refreshAttemptEdge=35,nativeRefreshWriter=isolation_writer)
        isolation_end = dict(config,phase='refresh-failed',reason='same-helper-terminal-receipt',helperExitCode=6,
                             helperPending=False,helperFailure='helper-terminal-nonzero-exit',
                             nativeRefreshWriter=dict(isolation_writer,phase='durably-settled',settled=True),
                             helperExitQuery=dict(schema=1,api='GetExitCodeProcess',attempted=True,succeeded=True,
                                                  errorDomain=None,error=None))
        deferred = dict(event='native-foreground-isolation', pid=37, writerProcessCreation100ns='10',
                        time='2026-12-08T12:18:00.000', phase='cold-return-deferred', family='gpd',
                        policy='VC-GPD-NATIVE-VISIBILITY-20261111', reason='owned-path-readback-not-returned',
                        transactionId='nv-fixture', configurationOnly=True, physicalInputObserved=False,
                        externalAccess='unverified')
        refusal = dict(event='native-foreground-isolation', pid=37, writerProcessCreation100ns='10',
                       producerPowerGeneration=4, edge=79, time='2026-12-08T12:18:00.000',
                       phase='deferred', reason='native-source-not-unique', admissionBlocker='no-native-game-source',
                       verificationScope='config-and-cycle-command-only', externalInputBlocked='unverified',
                       nativeSourceDiscoveryCompleteV1=False)
        cache = dict(captured=True,inputSource='xinput',connectedMask=1,primarySlot=0,sampleSequence=1,
                     powerGeneration=4,topologyGeneration=7,identityGeneration=2,currentIdentityGeneration=2,
                     captureBeginTick=100,readStartedTick=100,clockCopiesV1=15,cacheReadDefaultsV1=1)
        wait = dict(config,phase='restore-wait',reason='port-refresh-pending',cycleForRestore=True,
                    refreshSeriesActive=True,refreshTargetIndex=1,refreshTargetCount=1,refreshAttemptEdge=39,
                    nativeRefreshWriter=writer,inputBoundary=cache)
        terminal = dict(wait,phase='refresh-failed',reason='same-helper-terminal-receipt',helperExitCode=6,
                        helperPending=False, helperFailure='helper-terminal-nonzero-exit',
                        nativeRefreshWriter=dict(writer,phase='durably-settled',settled=True),
                        helperTerminalObservedTick=199,helperTerminalPollPathV1='maintenance',
                        helperExitQuery=dict(schema=1,api='GetExitCodeProcess',
                            attempted=True,succeeded=True,errorDomain=None,error=None),
                        inputBoundary=dict(cache,sampleSequence=2,captureBeginTick=200,readStartedTick=200))
        guide = dict(event='win5-menu-guide-read', schema=1, pid=37, writerProcessCreation100ns='10',
                     readStartedTick=200, observedTick=200, canonicalReadAttemptSequence=2, sequence=1,
                     readEpochsStable=True, readPower=4, readTopology=7, readIdentity=2, xinputSelectedSlot=0,
                     effectiveInputSource='xinput', configuredPersona='disabled',
                     selectedPhysicalCache=dict(root='SOURCE',xusbPath='XUSB-PATH'),
                     slots=[dict(slot=0,admitted=True,classifiedVirtual=False,identityUnknown=False,
                                 canonicalRc=0,canonicalPacket=400,slotEpisode=61,slotIdentityResolvedEpoch=2,
                                 slotPhysicalPath='xusb-path'), *({'slot':i} for i in range(1,4))])
        for reported, keep_valid, disk_matches in ((marker, True, True), (marker, False, True),
                (NATIVE_BUILD_MARKER + 'e' * 64, True, True), (marker, True, False)):
            with self.subTest(reported=reported), zipfile.ZipFile(archive, 'w') as z:
                native_digest = digest(native if disk_matches else b'other disk image')
                z.writestr('YeManCC-export-manifest.txt', 'processId=37\nnativeSha256=' + native_digest +
                           '\nexportOperation=' + json.dumps(op) + '\nexportedAtLocal=2026-12-08T12:20:50\n')
                running = dict(schemaVersion=1, markerKnown=True, compiledMarker=reported,
                               evidenceScope=RUNNING_NATIVE_SCOPE, writerPid=37, writerProcessCreation100ns='10')
                z.writestr('log-export-availability.json', json.dumps(dict(exportOperation=op, runningNativeBuild=running)))
                rejected = [dict(low, childId=1)] * 5 + [dict(low, time=None, requestIdPresent=True),
                            dict(low, time='2026-12-08T12:20:19.000', childId=1),
                            dict(low, writerProcessCreation100ns='11', childId=1),
                            dict(low, eventNamePresent=False)]
                z.writestr('native-lifecycle.log', ''.join(json.dumps(row) + '\n' for row in
                           ([low] if keep_valid else []) + rejected + [config, isolation_end, wait, terminal]))
                ui_refusal = dict(event='gamepad-ui-input-dropped', pid=37, writerProcessCreation100ns='10',
                                  time='2026-12-08T12:20:26.100', reason='window-hidden', repeat=False,
                                  uiAdmissionDropLaneV1=1, uiAdmissionWindowObservedAfterDecision=True)
                z.writestr('native-lifecycle.log.1', ''.join(json.dumps(row) + '\n' for row in
                           (dict(deferred, writerProcessCreation100ns='9'), deferred, refusal,
                            dict(refusal, writerProcessCreation100ns='9', nativeSourceDiscoveryCompleteV1=True),
                            ui_refusal, dict(ui_refusal, repeat=True), dict(ui_refusal, uiAdmissionDropLaneV1=True),
                            dict(ui_refusal, writerProcessCreation100ns='9'),
                            dict(ui_refusal, time='2026-12-08T12:20:22.100'),
                            dict(ui_refusal, time='2026-12-08T12:20:30.100'), dict(ui_refusal, time=None))))
                z.writestr('nested/native-lifecycle.log', ''.join(json.dumps(row) + '\n' for row in (config, isolation_end, wait)))
                z.writestr('frontend-trace-detail.log', '{}\n')
                z.writestr('nested/frontend-trace.log', '{}\n')
                z.writestr('native-detail.log', ''.join(json.dumps(row) + '\n' for row in (
                    dict(low, event='ipc-response-delivery-failed', hresult=-1), dict(low, childId=1),
                    guide if keep_valid else {k:v for k,v in guide.items() if k!='canonicalReadAttemptSequence'})))
                z.writestr('native-detail.log.1', json.dumps(dict(ui_refusal, repeat=True)) + '\n')
            extra = dict(state='retained', text='Synthetic observation only')
            note = dict(self.note, fieldZipSha256=digest(archive.read_bytes()), game='SYNTHETIC ONLY',
                        otherObservationV1=extra)
            self.path.write_text(json.dumps(note), encoding='utf-8')
            report = check_field(folder, archive, source, '2026-12-08T12:20:20+08:00',
                                 '2026-12-08T12:20:42+08:00', operator_cycle=self.path)
            preflight = check_field_identity(folder, archive)
            discovery_only = check_source_discovery(package, folder / 'DELIVERY-VERIFIED.json', archive, source)
            self.assertEqual(discovery_only['highFrequency'], 'keep-off')
            self.assertNotIn('admissionWindowV1', discovery_only)
            self.assertFalse(discovery_only['gameInputProven'])
            if disk_matches and reported == marker:
                ui_report = report['gamepadUiRefusalWindowV1']
                self.assertEqual(ui_report['rowsByLaneAndWindow'], {
                    'resident': {'in-window': {'window-hidden': 3, 'lane-mismatch': 1, 'unqualified-receipt': 1},
                                 'unqualified-time': {'window-hidden': 1}},
                    'detail': {'in-window': {'window-hidden': 1}}})
                self.assertTrue(ui_report['operatorClockCompared'])
                self.assertEqual(ui_report['residentRowsByOperatorClockV1'], {
                    'same-local-label-as-overlayPress': {'window-hidden': 1, 'lane-mismatch': 1, 'unqualified-receipt': 1},
                    'between-baselinePress-and-overlayOpen': {'window-hidden': 1},
                    'between-overlayClose-and-returnPress': {'window-hidden': 1},
                    'unqualified-local-time': {'window-hidden': 1}})
                overlay_refusal = report['nextEvidenceDecisionV1']['overlayNativeUiRefusalReviewV1']
                self.assertEqual(overlay_refusal['timingScope'], 'compared-operator-labels')
                self.assertEqual(set(overlay_refusal['retainedResidentRows']),
                                 {'same-local-label-as-overlayPress', 'unqualified-local-time'})
                self.assertEqual({row['operatorClockRelation'] for row in overlay_refusal['samples']},
                                 set(overlay_refusal['retainedResidentRows']))
                self.assertFalse(overlay_refusal['provesPressOrDelivery'])
                sample = ui_report['residentSamples'][0]['rawLineLocationV1']
                with zipfile.ZipFile(archive) as z:
                    payload = z.read('native-lifecycle.log.1')
                start = sample['byteOffset']
                raw = payload[start:start + sample['byteLength']]
                self.assertEqual(digest(raw), sample['rawLineSha256'])
                self.assertEqual(json.loads(raw), ui_refusal)
                self.assertEqual(report['frontendLowParseCoverageV1']['state'], 'no-root-frontend-low-member')
                self.assertEqual(discovery_only['state'], 'source-discovery-refusals-retained')
                self.assertEqual(discovery_only['nativeSourceDiscoveryIntakeV1']['rowsByBlockerAndState'],
                                 {'no-native-game-source': {'reported-incomplete': 1}})
                self.assertEqual(discovery_only['nativeLowParseCoverageV1']['state'], 'retained-members-parsed')
                field_coverage = discovery_only['nativeSourceDiscoveryFieldCoverageV1']
                self.assertEqual(field_coverage['state'], 'boolean-observed')
                self.assertEqual(field_coverage['rowsByFieldState'], {'reported-incomplete': 1})
                if keep_valid:
                    from convert_win5_operator_note_selftest import FULL
                    from check_win5_isolation_field import _identity_report
                    text = folder / 'operator-note.txt'
                    text.write_text(FULL.replace('按键时间：12:20:23   YMCC', '按键时间：12:20:26   YMCC'), encoding='utf-8')
                    automatic = check_field(folder, archive, source, None, None, operator_note=text)
                    self.assertEqual(automatic['operatorWindowSourceV1'], 'operator-reported-baseline-to-export')
                    self.assertEqual(automatic['operatorWindow']['startLocal'], '2026-12-08T12:20:21')
                    self.assertTrue(automatic['archiveReadCoverageComplete'])
                    self.assertIn('admissionWindowV1', automatic)
                    partial_text = folder / 'partial-note.txt'
                    partial_text.write_text(FULL.replace('12:20:23   YMCC', '         YMCC'), encoding='utf-8')
                    partial = check_field(folder, archive, source, None, None, operator_note=partial_text)
                    self.assertEqual(partial['operatorWindowGapV1']['fields']['overlayPress'], 'not-reported')
                    self.assertNotIn('operatorWindow', partial)
                    self.assertNotIn('admissionWindowV1', partial)
                    self.assertEqual(partial['operatorNoteWithoutWindowV1']['retainedOverlayJoinV1'], 'not-evaluated')
                    archive_context = partial['isolationArchiveWithoutOperatorWindowV1']
                    self.assertEqual(archive_context['state'], 'reviewed-retained-archive-context')
                    self.assertEqual(archive_context['nativeLowParseCoverageV1']['state'], 'retained-members-parsed')
                    self.assertEqual(archive_context['archiveSha256'], digest(archive.read_bytes()))
                    self.assertFalse(archive_context['operatorWindowApplied'] or archive_context['overlayJoinProven'] or
                                     archive_context['physicalOutcomeProven'])
                    for key in ('win5IsolationReturnHandoffArchiveContextV1', 'win5ColdReturnDeferredArchiveContextV1',
                                'win5NativeSourceDiscoveryArchiveContextV1', 'isolationRetentionContextV1',
                                'relatedExportEvidenceV1'):
                        self.assertEqual(archive_context[key], automatic[key])
                    related = archive_context['relatedExportEvidenceV1']
                    self.assertFalse(related['operatorWindowApplied'])
                    self.assertEqual(related['sourcesByTopicV1']['fanHeartbeatFailureWindowEvidenceV1'],
                                     'fan-resident-log')
                    self.assertEqual(related['topicsWithoutProjectionV1']['rtssFrameLimitEvidence'], 'missing')
                    self.assertNotIn('win5RetainedOverlayEdgesV1', archive_context)
                    self.assertEqual(partial['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                    self.assertEqual(partial['nextEvidenceDecisionV1']['state'], 'collect-or-verify-device-local-action-window')
                    self.assertNotIn('isolationArchiveWithoutOperatorWindowV1',
                                     check_field_identity(folder, archive, operator_note=partial_text))
                    from check_win5_isolation_field import audit_zip
                    for note_path in (text, partial_text):
                        with self.subTest(specialized_note=note_path.name), patch(
                                'check_win5_isolation_field.audit_zip', wraps=audit_zip) as audit:
                            specialized = check_field(None, archive, source, None, None, operator_note=note_path,
                                                      require_return_continuation=True,
                                                      package_reference=(package, folder / 'DELIVERY-VERIFIED.json'))
                        self.assertTrue(audit.call_args.kwargs['expand_return_edges'])
                        self.assertEqual('admission_action_window' in audit.call_args.kwargs, note_path == text)
                        self.assertFalse(specialized['referenceReturnContinuationMarkersV1']['fieldReceiptsProven'])
                        self.assertFalse(specialized['gameInputProven'])
                    for updates, expected in ((dict(zipSha256='0'*64), 'verify-original-archive-and-writer-before-recapture'),
                                              (dict(memberReadCoverageComplete=False), 'resolve-export-window-or-read-coverage')):
                        def altered_audit(*args, **kwargs):
                            self.assertEqual(kwargs, {'expand_return_edges': False},
                                             'no action window may reach the reader')
                            return dict(audit_zip(*args, **kwargs), **updates)
                        with self.subTest(unwindowed_audit=updates), patch('check_win5_isolation_field.audit_zip',
                                                                         side_effect=altered_audit):
                            changed = check_field(folder, archive, source, None, None, operator_note=partial_text)
                            self.assertEqual(changed['nextEvidenceDecisionV1']['state'], expected)
                            self.assertEqual(changed['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                            context = changed.get('isolationArchiveWithoutOperatorWindowV1', {})
                            self.assertEqual(context.get('state'), 'archive-read-coverage-incomplete'
                                             if 'memberReadCoverageComplete' in updates else None)
                            self.assertNotIn('win5NativeSourceDiscoveryArchiveContextV1', context)
                    for low_coverage in (dict(state='no-root-native-low-member', listedMembers=0),
                                dict(state='uninterpreted-physical-lines', uninterpretedPhysicalLines=1),
                                dict(state='retained-members-parsed', duplicateRootMembers={'distinctNames': 1, 'occurrences': 2}),
                                dict(state='root-members-uninspected', uninspectedMembers=1)):
                        def altered_low_coverage(*args, **kwargs):
                            audited = audit_zip(*args, **kwargs)
                            audited['commonEvidence']['nativeLowParseCoverage'] = low_coverage
                            return audited
                        with self.subTest(native_low=low_coverage), patch('check_win5_isolation_field.audit_zip',
                                                                 side_effect=altered_low_coverage):
                            changed = check_field(folder, archive, source, None, None, operator_note=partial_text)
                        context = changed['isolationArchiveWithoutOperatorWindowV1']
                        self.assertEqual(context['state'], 'retained-native-low-coverage-incomplete')
                        self.assertEqual(context['nativeLowParseCoverageV1'], low_coverage)
                        self.assertEqual(context['win5NativeSourceDiscoveryArchiveContextV1'],
                                         archive_context['win5NativeSourceDiscoveryArchiveContextV1'])
                        self.assertEqual(changed['nextEvidenceDecisionV1']['state'],
                                         'review-retained-native-low-coverage-before-window-attribution')
                        self.assertEqual(changed['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                        self.assertNotIn('admissionWindowV1', changed)
                    replacement = folder / 'replacement.zip'
                    with zipfile.ZipFile(archive) as original, zipfile.ZipFile(replacement, 'w') as copy_zip:
                        for entry in original.infolist():
                            copy_zip.writestr(entry, original.read(entry))
                        copy_zip.writestr('different-fixture.txt', b'replacement')
                    with patch('check_win5_isolation_field._identity_report',
                               side_effect=lambda delivery, _: _identity_report(delivery, replacement)), \
                         patch('check_win5_isolation_field.audit_zip') as audit:
                        swapped = check_field(folder, archive, source, None, None, operator_note=text)
                        audit.assert_not_called()
                    self.assertEqual(swapped['operatorWindowSourceV1'], 'note-zip-binding-mismatch')
                    self.assertEqual(swapped['operatorNoteWithoutWindowV1'], dict(
                        state='field-zip-sha-mismatch', retainedOverlayJoinV1='not-evaluated'))
                    self.assertNotIn('operatorWindow', swapped)
                    self.assertEqual(swapped['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                    missing = {k: v for k, v in refusal.items() if k != 'nativeSourceDiscoveryCompleteV1'}
                    invalid = dict(refusal, nativeSourceDiscoveryCompleteV1=1)
                    complete = dict(refusal, nativeSourceDiscoveryCompleteV1=True)
                    for rows, tail, state, field_state, counts in (
                            ([], b'', 'source-discovery-not-observed', 'no-retained-refusals', {}),
                            ([], b'{invalid}\n', 'source-discovery-coverage-incomplete', 'coverage-incomplete', {}),
                            ([missing, invalid], b'', 'source-discovery-refusals-retained',
                             'no-boolean-on-retained-refusals', {'not-reported': 1, 'unverified': 1}),
                            ([complete, missing], b'', 'source-discovery-refusals-retained',
                             'boolean-with-missing-or-unverified-rows', {'reported-complete': 1, 'not-reported': 1}),
                            ([complete], b'{invalid}\n', 'source-discovery-coverage-incomplete', 'coverage-incomplete',
                             {'reported-complete': 1})):
                        variant = folder / 'SYNTHETIC-DISCOVERY-CONTRAST.zip'
                        with zipfile.ZipFile(archive) as original, zipfile.ZipFile(variant, 'w') as contrast:
                            for entry in original.infolist():
                                value = (''.join(json.dumps(row) + '\n' for row in [deferred, *rows]).encode() + tail
                                         if entry.filename == 'native-lifecycle.log.1' else original.read(entry))
                                contrast.writestr(entry.filename, value)
                        result = check_source_discovery(package, folder / 'DELIVERY-VERIFIED.json', variant, source)
                        self.assertEqual(result['state'], state)
                        self.assertEqual(result['nativeSourceDiscoveryFieldCoverageV1']['state'], field_state)
                        self.assertEqual(result['nativeSourceDiscoveryFieldCoverageV1']['rowsByFieldState'], counts)
                        self.assertEqual(result['highFrequency'], 'keep-off')
            else:
                self.assertEqual(discovery_only['state'], 'field-build-unqualified')
                self.assertNotIn('nativeSourceDiscoveryIntakeV1', discovery_only)
                self.assertNotIn('nativeSourceDiscoveryFieldCoverageV1', discovery_only)
            if not disk_matches:
                identity = preflight['fieldIdentity']
                context = identity['diskMismatchRunningContextV1']
                self.assertEqual(context['observation']['state'], 'matching-same-writer-executing-marker')
                self.assertFalse(context['qualifyingBuildProven'])
                self.assertNotIn('runningNativeBuildV1', identity)
                self.assertEqual(preflight['state'], 'field-build-unqualified')
                self.assertEqual(preflight['nextEvidenceDecisionV1']['state'], 'reconcile-export-disk-and-running-build')
                self.assertEqual(preflight['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
                self.assertEqual(report['state'], 'field-build-unqualified')
                self.assertEqual(report['fieldIdentity'], identity)
                self.assertEqual(report['nextEvidenceDecisionV1'], preflight['nextEvidenceDecisionV1'])
                self.assertTrue({'gamepadIpcFailureContextV1', 'admissionWindowV1',
                                 'win5ColdReturnDeferredArchiveContextV1',
                                 'win5NativeSourceDiscoveryArchiveContextV1'}.isdisjoint(report))
                self.assertFalse(report['physicalReturnProven'])
                continue
            self.assertEqual(preflight['fieldIdentity'], report['fieldIdentity'])
            self.assertEqual(preflight['state'], 'field-build-qualified-window-unreviewed' if reported == marker
                             else 'field-build-unqualified')
            self.assertEqual(preflight['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
            self.assertFalse(preflight['physicalReturnProven'])
            self.assertTrue({'operatorWindow', 'operatorCycleV1', 'gamepadIpcFailureContextV1'}.isdisjoint(preflight))
            next_evidence = report['nextEvidenceDecisionV1']
            self.assertEqual(report['operatorCycleV1']['reportedOtherObservationV1'], extra)
            self.assertEqual(next_evidence['highFrequency'], 'keep-off')
            if reported != marker:
                self.assertEqual(report['state'], 'field-build-unqualified')
                self.assertNotIn('gamepadIpcFailureContextV1', report)
                self.assertNotIn('win5ReturnSlotArchiveContextV1', report)
                self.assertNotIn('win5IsolationReturnHandoffArchiveContextV1', report)
                self.assertNotIn('win5ColdReturnDeferredArchiveContextV1', report)
                self.assertNotIn('win5NativeSourceDiscoveryArchiveContextV1', report)
                continue
            discovery_key = 'win5NativeSourceDiscoveryArchiveContextV1'
            discovery = report[discovery_key]
            self.assertNotIn(discovery_key, preflight)
            self.assertNotIn(discovery_key, next_evidence)
            self.assertEqual(discovery['archiveSha256'], digest(archive.read_bytes()))
            self.assertTrue(discovery['memberReadCoverageComplete'])
            self.assertFalse(discovery['operatorWindowApplied'] or discovery['overlayJoinProven'] or
                             discovery['physicalOutcomeProven'])
            self.assertEqual(discovery['rowsByBlockerAndState'], {'no-native-game-source': {'reported-incomplete': 1}})
            location = discovery['firstLocationByBlockerAndState']['no-native-game-source']['reported-incomplete']
            self.assertEqual((location['member'], location['line']), ('native-lifecycle.log.1', 3))
            with zipfile.ZipFile(archive) as z:
                raw = z.read(location['member'])
            segment = raw[location['byteOffset']:location['byteOffset'] + location['byteLength']]
            self.assertEqual(segment, (json.dumps(refusal) + '\n').encode())
            self.assertEqual(location['rawLineSha256'], digest(segment))
            cold = report['win5ColdReturnDeferredArchiveContextV1']
            self.assertFalse(cold['operatorWindowApplied'] or cold['overlayJoinProven'] or cold['physicalReturnProven'])
            self.assertNotIn('win5ColdReturnDeferredArchiveContextV1', next_evidence)
            cold_member, = cold['members']
            self.assertEqual((cold_member['member'], cold_member['rows']), ('native-lifecycle.log.1', 1))
            receipt, = cold_member['examples']
            locator = receipt['rawLineLocationV1']
            self.assertEqual(locator['line'], 2)
            self.assertEqual(locator['rawLineSha256'], digest((json.dumps(deferred)+'\n').encode()))
            context=report['win5IsolationReturnHandoffArchiveContextV1']
            self.assertEqual(context['archiveSha256'],digest(archive.read_bytes()))
            self.assertTrue(context['memberReadCoverageComplete'])
            self.assertFalse(context['operatorWindowApplied'] or context['physicalReturnProven'] or context['gameConsumptionProven'])
            handoff,=context['observations']
            self.assertEqual((handoff['member'],handoff['archiveEntryOccurrence']),('native-lifecycle.log',0))
            self.assertEqual((handoff['leaseEdge'],handoff['isolationRefreshAttemptEdge'],handoff['returnRefreshAttemptEdge']),(35,35,39))
            attempt, = handoff['returnRefreshSeriesV1']['attempts']
            self.assertEqual(attempt['wait'], handoff['firstReturnWait'])
            self.assertEqual(attempt['terminalObservationClockV1']['reportedPollPathV1'], 'maintenance')
            with zipfile.ZipFile(archive) as z:
                native_rows=z.read('native-lifecycle.log')
            for key,expected in [('configurationReturnedWhileIsolationPending',config),
                                 ('isolationTerminal',isolation_end),('firstReturnWait',wait),
                                 ('returnTerminal',terminal)]:
                loc=attempt['terminal'] if key=='returnTerminal' else handoff[key]
                segment=native_rows[loc['byteOffset']:loc['byteOffset']+loc['byteLength']]
                self.assertEqual(segment,(json.dumps(expected)+'\n').encode())
                self.assertEqual(loc['rawLineSha256'],digest(segment))
            self.assertEqual(context['listedHandoffsOmitted'],0)
            evidence=report['win5ReturnSlotArchiveContextV1']
            self.assertEqual(evidence['archiveSha256'], digest(archive.read_bytes()))
            self.assertTrue(evidence['memberReadCoverageComplete'])
            self.assertFalse(evidence['operatorWindowApplied'])
            self.assertFalse(evidence['gameConsumptionProven'])
            self.assertFalse(evidence['terminalFrameIdentityProven'])
            item, = evidence['observations']
            self.assertEqual(item['terminal']['refreshAttemptEdge'], 39)
            self.assertEqual(item['terminal']['rawLineSha256'], digest((json.dumps(terminal)+'\n').encode()))
            observation=item['terminal']['terminalObservationClockV1']
            self.assertEqual((observation['observedTick'],observation['state']),
                             (199,'cache-read-started-after-native-terminal-observation'))
            self.assertFalse(observation['exactProcessExitTimeProven'] or observation['gameConsumptionProven'])
            match=item['sameReadAttempt']
            self.assertEqual(match['state'], 'same-read-attempt-cached-root-match' if keep_valid else 'not-observed')
            if keep_valid:
                self.assertEqual((match['line'],match['sampleSequence']), (3,2))
                loc=match['rawLineLocationV1']
                with zipfile.ZipFile(archive) as z:
                    raw=z.read('native-detail.log')
                self.assertEqual(loc['member'], 'native-detail.log')
                self.assertEqual(loc['archiveEntryOccurrence'], 0)
                self.assertEqual(loc['archiveSha256'], evidence['archiveSha256'])
                self.assertEqual(loc['byteOffset'], raw.rindex(b'\n', 0, len(raw)-1)+1)
                self.assertTrue(loc['spanIncludesLf'])
                segment=raw[loc['byteOffset']:loc['byteOffset']+loc['byteLength']]
                self.assertEqual(segment, (json.dumps(guide)+'\n').encode())
                self.assertEqual(loc['rawLineSha256'], digest(segment))
            self.assertFalse(next_evidence['physicalOutcomeProven'])
            self.assertEqual(next_evidence['highFrequency'], 'keep-off')
            ipc = report['gamepadIpcFailureContextV1']
            self.assertEqual(ipc['retainedRowsByLane'], {'low': {'in-window': 1} if keep_valid else {},
                                                         'detail': {'in-window': 1}})
            rejected_view = next_evidence['overlayLowIpcRejectedReviewV1']
            self.assertEqual(rejected_view['rowsByWindowRelation'], {
                'in-window': {'main-target-shape': 5, 'message-shape': 1},
                'unqualified-time': {'main-target-shape': 1}})
            selected = rejected_view['rawRowSamplesV1']
            shift = int(keep_valid)
            self.assertEqual([(w['line'] - shift, w['rejectionReason']) for w in selected],
                             [(i, 'main-target-shape') for i in (1, 2, 3, 4, 6)] + [(9, 'message-shape')])
            raw = [(json.dumps(row) + '\n').encode() for row in ([low] if keep_valid else []) + rejected]
            for sample in selected:
                i = sample['line'] - 1
                self.assertEqual(sample['member'], 'native-lifecycle.log')
                self.assertNotIn('sameWindowActionContext', sample)
                self.assertEqual(sample['rawLineLocationV1']['byteOffset'], sum(map(len, raw[:i])))
                self.assertEqual(sample['rawLineLocationV1']['rawLineSha256'], digest(raw[i]))
            self.assertFalse(rejected_view['provesTargetFailure'])
            if not keep_valid:
                self.assertNotIn('overlayLowIpcFailureReviewV1', next_evidence)
                self.assertEqual(next_evidence['state'], 'review-existing-native-ui-admission-before-recapture')
                continue
            self.assertEqual(next_evidence['state'], 'review-existing-low-gamepad-ipc-before-recapture')
            review = next_evidence['overlayLowIpcFailureReviewV1']
            self.assertEqual(review['mainTargetUnavailableLowRowsV1'], dict(inWindow=1, unqualifiedTime=0))
            self.assertEqual(review['rowsByOperatorClockV1'], {
                'same-local-label-as-overlayPress': {'rows': 1, 'mainTargetUnavailable': 1}})
            witness, = review['witnesses']
            self.assertEqual(witness['rawLineLocationV1']['rawLineSha256'], digest((json.dumps(low) + '\n').encode()))
            self.assertEqual(review['lowMainTargetUnavailableWitnessesV1'], [witness])
            self.assertFalse(review['provesOperatorPressOrTargetFailure'])

    def test_return_gap_clock_comparison_respects_operator_precision(self):
        from datetime import datetime
        from check_win5_isolation_field import isolation_return_gap_clock_context

        gap = dict(previousTerminalTimeLocal='2026-12-12T14:51:35.577',
                   nextWaitTimeLocal='2026-12-12T14:53:34.000', elapsedMs=118422)
        handoff = dict(member='native-lifecycle.log', archiveEntryOccurrence=0, leaseEdge=43,
                       powerGeneration=9296907, returnRefreshSeriesV1=dict(interTargetReceiptGapsV1=dict(gaps=[gap])))
        archive = dict(archiveSha256='b'*64, memberReadCoverageComplete=True, observations=[handoff])
        clock = (('returnPress', datetime(2026, 12, 12, 14, 51, 35), 1_000_000),)
        result = isolation_return_gap_clock_context(archive, clock)
        row, = result['observations']
        self.assertEqual(row['previousTerminalClockRelation'], 'same-local-label-as-returnPress')
        self.assertEqual(row['nextWaitClockRelation'], 'after-returnPress')
        self.assertEqual(row['gap']['elapsedMs'], 118422)
        self.assertEqual(row['retainedContinuationStageV1']['state'], 'queue-receipt-unobserved')
        self.assertFalse(result['operatorOverlayJoinProven'] or result['gameConsumptionProven'])
        self.assertIsNone(isolation_return_gap_clock_context(archive, ()))
        self.assertIsNone(isolation_return_gap_clock_context(dict(archive, memberReadCoverageComplete=False), clock))
        timing = dict(queueSubmission='enqueued', queueReceipt={'line': 5}, workEntry={'line': 6},
                      queueTimeLocal='2026-12-12T14:51:35.900', workEntryTimeLocal='2026-12-12T14:51:36.000')
        gap['returnContinuationV1'] = timing
        row, = isolation_return_gap_clock_context(archive, clock)['observations']
        self.assertEqual(row['queueClockRelation'], 'same-local-label-as-returnPress')
        self.assertEqual(row['workEntryClockRelation'], 'after-returnPress')
        timing['workEntryTimeLocal'] = '2026-12-12T14:51:35.700'
        visual = dict(state='first-press-after-visual-disappearance',
                      reportedTime='2026-12-12T14:51:35.900001+08:00', reportedPrecisionUs=1)
        timed, = isolation_return_gap_clock_context(archive, clock, visual)['observations']
        self.assertEqual(timed['visualDisappearanceRelationsV1'], dict(
            previousTerminal='before-overlayDisappeared', queue='overlaps-local-label-of-overlayDisappeared',
            workEntry='before-overlayDisappeared', nextWait='after-overlayDisappeared'))
        row, = isolation_return_gap_clock_context(archive, clock)['observations']
        self.assertEqual(row['queueClockRelation'], 'inconsistent-local-order')
        self.assertEqual(row['workEntryClockRelation'], 'inconsistent-local-order')
        gap['nextWaitTimeLocal'] = '2026-12-12T14:51:34.000'
        self.assertIsNone(isolation_return_gap_clock_context(archive, clock))
        handoff['returnRefreshSeriesV1'] = dict(returnContinuationWithoutNextWaitV1=dict(
            previousTerminalTimeLocal='2026-12-12T14:51:35.577',
            queueSubmission='enqueued', queueReceipt={'line': 5},
            queueTimeLocal='2026-12-12T14:51:36.000', nextWaitState='not-observed'))
        row, = isolation_return_gap_clock_context(archive, clock)['observations']
        self.assertEqual(row['queueClockRelation'], 'after-returnPress')
        self.assertEqual(row['continuationWithoutNextWait']['nextWaitState'], 'not-observed')
        self.assertNotIn('nextWaitClockRelation', row)

    def test_return_continuation_projects_from_zip_to_operator_clock(self):
        from datetime import datetime
        from check_win5_isolation_field import (isolation_return_gap_clock_context,
                                                isolation_return_handoff_archive_context,
                                                next_isolation_evidence)
        from log_lane_audit import audit_zip

        birth = '134401866149618551'
        operation = dict(schema=1, id='37-400-1', ordinal='1', startedTickMs='400', writerPid=37,
                         writerProcessCreation100ns=birth,
                         scope='admitted-ordinary-log-export;diagnostic-correlation-only')

        def writer(ordinal, tick):
            attempt = f'37-{birth}-{tick}-{ordinal}'
            return dict(attemptId=attempt, jobName=f'Local\\YMCC.Native.Refresh.{attempt}', parentPid=37,
                        childPid=37+ordinal, phase='created-in-exact-job', reserved=True,
                        settled=False, writerFence='inherited-exclusive-owner-file-v1')

        def terminal(row, exit_code):
            return dict(row, phase='refresh-failed' if exit_code else 'refresh-completed',
                        reason='same-helper-terminal-receipt', helperPending=False, helperExitCode=exit_code,
                        helperFailure='helper-terminal-nonzero-exit' if exit_code else '',
                        nativeRefreshWriter=dict(row['nativeRefreshWriter'], phase='durably-settled', settled=True),
                        helperExitQuery=dict(schema=1, api='GetExitCodeProcess', attempted=True,
                                             succeeded=True, errorDomain=None, error=None))

        base = dict(event='native-foreground-isolation', pid=37, writerProcessCreation100ns=birth,
                    powerGeneration=4, edge=35, sourceRoot='source', configurationReturned=True)
        returned = dict(base, phase='config-returned', cycleForRestore=False, refreshAttemptEdge=35,
                        nativeRefreshWriter=writer(1, 40), helperPending=True, helperExitCode=259)
        first_wait = dict(returned, phase='restore-wait', reason='port-refresh-pending', cycleForRestore=True,
                          nativeRefreshWriter=writer(2, 90), refreshAttemptEdge=39, refreshSeriesActive=True,
                          refreshTargetIndex=1, refreshTargetCount=2,
                          inputBoundary=dict(captured=True, captureBeginTick=100, captureEndTick=100))
        first_end = dict(terminal(first_wait, 0), helperTerminalObservedTick=120,
                         helperTerminalPollPathV1='maintenance', time='2026-12-12T14:51:35.577',
                         inputBoundary=dict(captured=True, captureBeginTick=120, captureEndTick=120))
        queue = dict(base, phase='return-continuation-queue', returnContinuationObservedTick=130,
                     previousHelperAttemptId=first_wait['nativeRefreshWriter']['attemptId'],
                     refreshAttemptEdge=39, refreshTargetIndex=1, refreshTargetCount=2,
                     time='2026-12-12T14:51:35.900')
        work = dict(queue, phase='return-continuation-work-entry', returnContinuationObservedTick=180,
                    time='2026-12-12T14:51:36.000')
        next_wait = dict(first_wait, nativeRefreshWriter=writer(3, 195), refreshAttemptEdge=40,
                         refreshTargetIndex=2, time='2026-12-12T14:51:36.100',
                         inputBoundary=dict(captured=True, captureBeginTick=200, captureEndTick=205))
        operator_clock = (('returnPress', datetime(2026, 12, 12, 14, 51, 35), 1_000_000),)
        member = 'native-lifecycle.log'
        archive = self.path.with_suffix('.zip')
        for stage, receipts in (
                ('queue-only', [dict(queue, queueSubmission='refused')]),
                ('work-entry', [dict(queue, queueSubmission='enqueued'), work]),
                ('refused-work-entry', [dict(queue, queueSubmission='refused'), work]),
                ('refused-next-wait', [dict(queue, queueSubmission='refused'), work, next_wait]),
                ('next-wait', [dict(queue, queueSubmission='coalesced'), work, next_wait])):
            with self.subTest(stage=stage):
                raw = [(json.dumps(row) + '\r\n').encode() for row in
                       [returned, terminal(returned, 6), first_wait, first_end, *receipts]]
                payload = b''.join(raw)
                with zipfile.ZipFile(archive, 'w') as output:
                    output.writestr('YeManCC-export-manifest.txt',
                                    f'processId=37\nexportOperation={json.dumps(operation)}\n')
                    output.writestr(member, payload)
                audit = audit_zip(archive, {'baseEvents': ['native-foreground-isolation']})
                handoffs = isolation_return_handoff_archive_context(audit, operation)
                self.assertIsNotNone(handoffs)
                result = isolation_return_gap_clock_context(handoffs, operator_clock)
                self.assertIsNotNone(result)
                row, = result['observations']
                self.assertEqual(result['archiveSha256'], hashlib.sha256(archive.read_bytes()).hexdigest())
                self.assertEqual((row['member'], row['archiveEntryOccurrence'], row['leaseEdge'], row['powerGeneration']),
                                 (member, 0, 35, 4))
                self.assertFalse(result['operatorOverlayJoinProven'] or result['gameConsumptionProven'])
                self.assertEqual(row['previousTerminalClockRelation'], 'same-local-label-as-returnPress')
                self.assertEqual(row['queueClockRelation'], 'same-local-label-as-returnPress')
                if stage in ('next-wait', 'refused-next-wait'):
                    gap = row['gap']
                    continuation = gap['returnContinuationV1']
                    self.assertEqual(gap['elapsedMs'], 85)
                    self.assertEqual(gap['observedIntervalsV1'], [
                        dict(fromStage='previousTerminal', toStage='queueReceipt', elapsedMs=10),
                        dict(fromStage='queueReceipt', toStage='workEntry', elapsedMs=50),
                        dict(fromStage='workEntry', toStage='nextAttemptPreparation', elapsedMs=15),
                        dict(fromStage='nextAttemptPreparation', toStage='nextWaitCaptureEnd', elapsedMs=10)])
                    self.assertEqual(gap['previousTerminalPollPathV1'], 'maintenance')
                    self.assertEqual(gap['previousTerminalOutcomeV1'], 'reported-zero-exit')
                    self.assertEqual(row['nextWaitClockRelation'], 'after-returnPress')
                    self.assertEqual(continuation['workEntryToNextAttemptPreparationMs'], 15)
                    self.assertEqual(gap['nextAttemptIdClockV1']['elapsedToNextWaitCaptureEndMs'], 10)
                    self.assertNotIn('continuationWithoutNextWait', row)
                else:
                    continuation = row['continuationWithoutNextWait']
                    self.assertEqual(continuation['nextWaitState'], 'not-observed')
                    self.assertNotIn('nextWaitClockRelation', row)
                    self.assertNotIn('gap', row)
                expected_stage = {'queue-only': 'queue-refused', 'work-entry': 'next-wait-unobserved',
                                  'refused-work-entry': 'queue-refused-later-work-observed-next-wait-unobserved',
                                  'refused-next-wait': 'queue-refused-later-work-and-next-wait-observed',
                                  'next-wait': 'queue-work-entry-and-next-wait-observed'}[stage]
                self.assertEqual(row['retainedContinuationStageV1']['state'], expected_stage)
                self.assertFalse(row['retainedContinuationStageV1']['sameQueuedItemProven'])
                self.assertEqual(continuation['queueSubmission'], receipts[0]['queueSubmission'])
                self.assertEqual(continuation['terminalToQueueMs'], 10)
                self.assertFalse(continuation['sameQueuedItemProven'])
                witnesses = [(continuation['queueReceipt'], 5)]
                if stage == 'queue-only':
                    self.assertNotIn('workEntry', continuation)
                    self.assertNotIn('workEntryClockRelation', row)
                else:
                    self.assertEqual(continuation['queueReceiptToWorkEntryMs'], 50)
                    self.assertEqual(row['workEntryClockRelation'], 'after-returnPress')
                    witnesses.append((continuation['workEntry'], 6))
                for locator, line in witnesses:
                    start = locator['byteOffset']
                    witness = payload[start:start + locator['byteLength']]
                    self.assertEqual(locator['line'], line)
                    self.assertEqual(witness, raw[line-1])
                    self.assertEqual(locator['rawLineSha256'], hashlib.sha256(witness).hexdigest())

                return_clock = tuple((label, datetime(2026, 12, 12, 14, 51, second), 1_000_000)
                                     for label, second in (('overlayClose', 33), ('returnPress', 34),
                                                           ('exportRequested', 38)))
                report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                              operatorCycleV1=dict(operatorObservationV1=dict(phaseObservationsV1=dict(rows=[
                                  dict(symptom='game-did-not-respond-after-close')]))),
                              win5ReturnGapOperatorClockContextV1=isolation_return_gap_clock_context(
                                  handoffs, return_clock))
                advice = next_isolation_evidence(report)['returnContinuationReviewV1']
                self.assertEqual(advice['observations'][0]['state'], expected_stage)
                if 'gap' in row:
                    self.assertEqual(advice['observations'][0]['observedIntervalsV1'], gap['observedIntervalsV1'])
                self.assertEqual(advice['observations'][0]['nextOrdinaryCheck'], {
                    'queue-only': 'review-queue-refusal',
                    'work-entry': 'locate-work-entry-to-next-wait-receipt',
                    'refused-work-entry': 'identify-later-work-trigger-after-queue-refusal',
                    'refused-next-wait': 'identify-later-work-trigger-after-queue-refusal',
                    'next-wait': 'compare-next-wait-with-observed-game-response',
                }[stage])
                self.assertFalse(advice['operatorOverlayJoinProven'] or advice['gameConsumptionProven'])
                for label in ('queue', 'workEntry'):
                    field = label + 'TimeLocal'
                    if field not in continuation:
                        continue
                    for replacement, relation in ((None, 'unqualified-local-time'),
                                                  ('2026-12-12T14:51:33.000', 'inconsistent-local-order')):
                        changed = copy.deepcopy(handoffs)
                        series = changed['observations'][0]['returnRefreshSeriesV1']
                        if 'gap' in row:
                            changed_continuation = series['interTargetReceiptGapsV1']['gaps'][0]['returnContinuationV1']
                        else:
                            changed_continuation = series['returnContinuationWithoutNextWaitV1']
                        changed_continuation[field] = replacement
                        context = isolation_return_gap_clock_context(changed, return_clock)
                        observed, = context['observations']
                        self.assertEqual(observed[label + 'ClockRelation'], relation)
                        self.assertEqual(observed['retainedContinuationStageV1']['state'], expected_stage)
                        decision = next_isolation_evidence(dict(report, win5ReturnGapOperatorClockContextV1=context))
                        self.assertNotIn('returnContinuationReviewV1', decision)
                report['win5ReturnGapOperatorClockContextV1'] = result
                self.assertNotIn('returnContinuationReviewV1', next_isolation_evidence(report))

        # A configuration return can start without a pending isolation helper.
        # Its own target attempts and continuation receipts remain attributable.
        config_only = dict(base, phase='config-returned', reason='hide-failed-or-owner-changed',
                           helperPending=False, refreshAttemptEdge=0)
        for has_next, mixed in ((False, False), (True, False), (True, True)):
            with self.subTest(return_only_next=has_next, mixed_handoffs=mixed):
                sequence = [config_only, first_wait, first_end, dict(queue, queueSubmission='enqueued'), work]
                if has_next:
                    next_end = dict(terminal(next_wait, 0), helperTerminalObservedTick=220,
                                    helperTerminalPollPathV1='maintenance', time='2026-12-12T14:51:36.120',
                                    inputBoundary=dict(captured=True, captureBeginTick=220, captureEndTick=220))
                    sequence.extend([next_wait, next_end,
                                     dict(base, phase='restored-old-config', reason='old-root-no-longer-current')])
                if mixed:
                    sequence.extend(dict(row, edge=36) for row in
                                    (returned, terminal(returned, 6), first_wait, first_end))
                with zipfile.ZipFile(archive, 'w') as output:
                    output.writestr('YeManCC-export-manifest.txt',
                                    f'processId=37\nexportOperation={json.dumps(operation)}\n')
                    output.writestr(member, ''.join(json.dumps(row) + '\n' for row in sequence))
                audit = audit_zip(archive, {'baseEvents': ['native-foreground-isolation']})
                context = isolation_return_handoff_archive_context(audit, operation)
                self.assertIsNotNone(context)
                self.assertEqual([h['leaseEdge'] for h in context['observations']], [36] if mixed else [])
                separate, = context['returnSeriesWithoutHandoffV1']
                self.assertEqual(separate['configurationReturn']['line'], 1)
                self.assertNotIn('isolationTerminal', separate)
                if has_next:
                    self.assertEqual(separate['reportedLeaseCloseV1']['locator']['line'], 8)
                timed = isolation_return_gap_clock_context(context, return_clock)
                observed, = timed['observations']
                self.assertFalse(observed['isolationHandoffObserved'])
                self.assertEqual(observed['leaseEdge'], 35)
                if has_next:
                    self.assertEqual(observed['gap']['nextWait']['line'], 6)
                    continuation = observed['gap']['returnContinuationV1']
                else:
                    continuation = observed['continuationWithoutNextWait']
                self.assertEqual((continuation['queueReceipt']['line'], continuation['workEntry']['line']), (4, 5))
                decision = next_isolation_evidence(dict(report, win5ReturnGapOperatorClockContextV1=timed))
                stage, = decision['returnContinuationReviewV1']['observations']
                self.assertFalse(stage['isolationHandoffObserved'])
                self.assertEqual(stage['state'], 'queue-work-entry-and-next-wait-observed' if has_next
                                 else 'next-wait-unobserved')

        # A rotation can separate the configuration return and terminal from
        # the continuation receipts. Keep the latter visible without joining.
        queue_row = dict(queue, queueSubmission='enqueued')
        raw = [(json.dumps(row) + '\n').encode() for row in
               [queue_row, work, dict(work, writerProcessCreation100ns='10'),
                dict(work, returnContinuationObservedTick=0)]]
        with zipfile.ZipFile(archive, 'w') as output:
            output.writestr('YeManCC-export-manifest.txt',
                            f'processId=37\nexportOperation={json.dumps(operation)}\n')
            output.writestr('native-lifecycle.log.1', ''.join(json.dumps(row) + '\n' for row in
                            (returned, terminal(returned, 6), first_wait, first_end)))
            output.writestr(member, b''.join(raw))
            output.writestr('native-detail.log', raw[0])
        audit = audit_zip(archive, {'baseEvents': ['native-foreground-isolation']})
        handoffs = isolation_return_handoff_archive_context(audit, operation)
        orphan, = handoffs['continuationWithoutIndexedReturnV1']['members']
        self.assertEqual((orphan['member'], orphan['archiveEntryOccurrence']), (member, 0))
        self.assertEqual(orphan['rowsByPhase'], {'return-continuation-queue': 1, 'return-continuation-work-entry': 1})
        self.assertFalse(orphan['crossMemberPairingPerformed'])
        candidate, = handoffs['adjacentRotationContinuationCandidatesV1']
        self.assertEqual([candidate[stage]['member'] for stage in ('terminal', 'queue', 'workEntry')],
                         ['native-lifecycle.log.1', member, member])
        self.assertEqual([candidate[stage]['receipt']['line'] for stage in ('terminal', 'queue', 'workEntry')],
                         [4, 1, 2])
        self.assertFalse(candidate['sameQueuedItemProven'] or candidate['gameConsumptionProven'])
        self.assertEqual(candidate['observedIntervalsV1'], [
            dict(fromStage='previousTerminal', toStage='queueReceipt', elapsedMs=10),
            dict(fromStage='queueReceipt', toStage='workEntry', elapsedMs=50)])
        for conflict in ('source-root', 'duplicate-queue', 'reversed-tick', 'ambiguous-member'):
            with self.subTest(conflict=conflict):
                changed = copy.deepcopy(audit)
                active = next(item for item in changed['files'] if item['file'] == member)
                receipts = active['nativeForegroundConfigurationReturnProgress'][base['event']][
                    'continuationWithoutIndexedReturnV1']['witnesses']
                if conflict == 'source-root':
                    receipts[1]['sourceRoot'] = 'different-source'
                elif conflict == 'duplicate-queue':
                    receipts.append(receipts[0].copy())
                elif conflict == 'reversed-tick':
                    receipts[1]['returnContinuationObservedTick'] = 121
                else:
                    changed['commonEvidence']['nativeLowParseCoverage']['duplicateRootMembers'] = dict(occurrences=2)
                self.assertNotIn('adjacentRotationContinuationCandidatesV1',
                                 isolation_return_handoff_archive_context(changed, operation))
        close = dict(base, phase='restored-old-config', reason='old-root-no-longer-current',
                     time='2026-12-12T14:51:36.050')
        for tail, expected_wait in (
                ([queue_row, work, next_wait], True),
                ([queue_row, work, close, next_wait], False),
                ([queue_row, work, dict(close, time='2026-12-12T14:51:39.000'), next_wait], False),
                ([queue_row, work, {key: value for key, value in close.items() if key != 'time'}, next_wait], False),
                ([queue_row, work, next_wait, close], True),
                ([queue_row, work, dict(close, edge=36), next_wait], True),
                ([queue_row, work, next_wait, next_wait], False),
                ([queue_row, next_wait, work], False),
                ([queue_row, work, dict(next_wait, refreshTargetIndex=1)], False),
                ([queue_row, work, dict(next_wait, inputBoundary=dict(
                    captured=True, captureBeginTick=179, captureEndTick=205))], False)):
            with self.subTest(cross_rotation_next_wait=expected_wait, tail=tail):
                with zipfile.ZipFile(archive, 'w') as output:
                    output.writestr('YeManCC-export-manifest.txt',
                                    f'processId=37\nexportOperation={json.dumps(operation)}\n')
                    output.writestr('native-lifecycle.log.1', ''.join(json.dumps(row) + '\n' for row in
                                    (returned, terminal(returned, 6), first_wait, first_end)))
                    tail_lines = [(json.dumps(row) + '\n').encode() for row in tail]
                    payload = b''.join(tail_lines)
                    output.writestr(member, payload)
                split_audit = audit_zip(archive, {'baseEvents': ['native-foreground-isolation']})
                split = isolation_return_handoff_archive_context(split_audit, operation)
                matched, = split['adjacentRotationContinuationCandidatesV1']
                self.assertEqual('nextWait' in matched, expected_wait)
                close_witness = matched.get('reportedLeaseCloseBeforeNextWaitV1')
                if close_witness:
                    locator = close_witness['receipt']
                    self.assertEqual(locator['line'], 3)
                    self.assertEqual(locator['rawLineSha256'], hashlib.sha256(tail_lines[2]).hexdigest())
                    report['win5ReturnGapOperatorClockContextV1'] = isolation_return_gap_clock_context(split, return_clock)
                    decision = next_isolation_evidence(report)
                    self.assertEqual(decision['highFrequency'], 'keep-off')
                    review = decision['adjacentRotationContinuationReviewV1']
                    relation = {'2026-12-12T14:51:36.050': 'between-returnPress-and-exportRequested',
                                '2026-12-12T14:51:39.000': 'after-exportRequested',
                                None: 'unqualified-local-time'}[tail[2].get('time')]
                    self.assertEqual(review['observations'][0]['reportedLeaseCloseClockRelation'], relation)
                    expected_check = ('review-reported-lease-close-before-next-wait' if tail[2] == close else
                                      'locate-work-entry-to-next-wait-receipt')
                    self.assertEqual(review['nextOrdinaryCheck'], expected_check)
                    self.assertEqual(review['observations'][0]['reportedLeaseCloseBeforeNextWaitV1']['receipt'], locator)
                if expected_wait:
                    self.assertNotIn('reportedLeaseCloseBeforeNextWaitV1', matched)
                    locator = matched['nextWait']['receipt']
                    offset = locator['byteOffset']
                    wait_bytes = tail_lines[tail.index(next_wait)]
                    self.assertEqual(payload[offset:offset + locator['byteLength']], wait_bytes)
                    self.assertEqual(locator['rawLineSha256'], hashlib.sha256(wait_bytes).hexdigest())
                    self.assertEqual(matched['observedIntervalsV1'][-1], dict(
                        fromStage='workEntry', toStage='nextWaitCaptureEnd', elapsedMs=25))
                    report['win5ReturnGapOperatorClockContextV1'] = isolation_return_gap_clock_context(split, return_clock)
                    review = next_isolation_evidence(report)['adjacentRotationContinuationReviewV1']
                    self.assertEqual(review['nextOrdinaryCheck'], 'compare-next-wait-with-observed-game-response')
                    self.assertFalse(review['gameConsumptionProven'])
        for witness, row_bytes in zip(orphan['witnesses'], raw, strict=False):
            locator = witness['receipt']
            start, length = locator['byteOffset'], locator['byteLength']
            self.assertEqual(b''.join(raw)[start:start+length], row_bytes)
            self.assertEqual(locator['rawLineSha256'], hashlib.sha256(row_bytes).hexdigest())
        self.assertEqual(len(orphan['witnesses']), 2)
        clock_context = isolation_return_gap_clock_context(handoffs, operator_clock)
        self.assertEqual(clock_context['observations'], [])
        compared, = clock_context['adjacentRotationContinuationClockV1']
        self.assertEqual(compared['operatorClockRelations'], dict(
            terminal='same-local-label-as-returnPress', queue='same-local-label-as-returnPress',
            workEntry='after-returnPress'))
        unmatched = clock_context['unmatchedContinuationClockV1']
        self.assertEqual([row['operatorClockRelation'] for row in unmatched['witnesses']],
                         ['same-local-label-as-returnPress', 'after-returnPress'])
        report['win5ReturnGapOperatorClockContextV1'] = clock_context
        self.assertNotIn('unmatchedReturnContinuationReviewV1', next_isolation_evidence(report))
        report['win5ReturnGapOperatorClockContextV1'] = isolation_return_gap_clock_context(handoffs, return_clock)
        decision = next_isolation_evidence(report)
        self.assertNotIn('returnContinuationReviewV1', decision)
        review = decision['unmatchedReturnContinuationReviewV1']
        self.assertEqual(len(review['observations']), 2)
        self.assertEqual(review['nextOrdinaryCheck'], 'review-adjacent-retained-lifecycle-members')
        self.assertFalse(review['crossMemberPairingPerformed'] or review['gameConsumptionProven'])
        self.assertNotIn('adjacentRotationContinuationReviewV1', next_isolation_evidence(
            dict(report, win5ReturnGapOperatorClockContextV1=clock_context)))
        strict_return_clock = tuple((label, datetime(2026, 12, 12, 14, 51, second), 1_000_000)
                                    for label, second in (('overlayClose', 33), ('returnPress', 37),
                                                          ('exportRequested', 40)))
        visual = dict(state='first-press-after-visual-disappearance',
                      reportedTime='2026-12-12T14:51:35.900+08:00', reportedPrecisionUs=1000)
        report['win5ReturnGapOperatorClockContextV1'] = isolation_return_gap_clock_context(
            handoffs, strict_return_clock, visual)
        adjacent_review = next_isolation_evidence(report)['adjacentRotationContinuationReviewV1']
        self.assertEqual(adjacent_review['nextOrdinaryCheck'], 'locate-work-entry-to-next-wait-receipt')
        observed, = adjacent_review['observations']
        self.assertEqual(set(observed['operatorClockRelations'].values()), {'between-overlayClose-and-returnPress'})
        self.assertEqual(observed['observedIntervalsV1'], candidate['observedIntervalsV1'])
        self.assertEqual(observed['visualDisappearanceRelationsV1'], dict(
            previousTerminal='before-overlayDisappeared', queue='same-local-label-as-overlayDisappeared',
            workEntry='after-overlayDisappeared'))
        for fractional_disappearance, expected in (
                ('900999', 'overlaps-local-label-of-overlayDisappeared'),
                ('901000', 'before-overlayDisappeared')):
            with self.subTest(fractional_disappearance=fractional_disappearance):
                fine_visual = dict(visual, reportedTime=f'2026-12-12T14:51:35.{fractional_disappearance}+08:00',
                                   reportedPrecisionUs=1)
                fine, = isolation_return_gap_clock_context(handoffs, strict_return_clock, fine_visual)[
                    'adjacentRotationContinuationClockV1']
                self.assertEqual(fine['visualDisappearanceRelationsV1']['queue'], expected)
        for microsecond, expected in ((900999, 'overlaps-local-label-of-returnPress'),
                                      (901000, 'between-overlayClose-and-returnPress')):
            with self.subTest(return_press_microsecond=microsecond):
                fine_clock = (strict_return_clock[0],
                              ('returnPress', datetime(2026, 12, 12, 14, 51, 35, microsecond), 1),
                              strict_return_clock[2])
                context = isolation_return_gap_clock_context(handoffs, fine_clock)
                projected, = context['adjacentRotationContinuationClockV1']
                self.assertEqual(projected['operatorClockRelations']['queue'], expected)
                decision = next_isolation_evidence(dict(report, win5ReturnGapOperatorClockContextV1=context))
                self.assertEqual('adjacentRotationContinuationReviewV1' in decision, microsecond == 901000)
        self.assertFalse(adjacent_review['sameQueuedItemProven'] or adjacent_review['operatorOverlayJoinProven'] or
                         adjacent_review['gameConsumptionProven'])
        with zipfile.ZipFile(archive, 'w') as output:
            output.writestr('YeManCC-export-manifest.txt',
                            f'processId=37\nexportOperation={json.dumps(operation)}\n')
            output.writestr('native-lifecycle.log.1', ''.join(json.dumps(row) + '\n' for row in
                            (returned, terminal(returned, 6), first_wait, first_end)))
            output.writestr(member, ''.join(json.dumps(row) + '\n' for row in
                            (dict(queue_row, queueSubmission='refused'), work)))
        refused_audit = audit_zip(archive, {'baseEvents': ['native-foreground-isolation']})
        refused_handoffs = isolation_return_handoff_archive_context(refused_audit, operation)
        report['win5ReturnGapOperatorClockContextV1'] = isolation_return_gap_clock_context(
            refused_handoffs, strict_return_clock)
        refusal = next_isolation_evidence(report)['adjacentRotationContinuationReviewV1']
        self.assertEqual(refusal['nextOrdinaryCheck'], 'identify-later-work-trigger-after-queue-refusal')
        observed, = refusal['observations']
        self.assertEqual(observed['retainedContinuationStageV1']['state'],
                         'queue-refused-later-work-observed-next-wait-unobserved')
        for extra, omitted_key in ((next_wait, 'unanchoredWaitRowsOmitted'),
                                   (close, 'unanchoredCloseRowsOmitted')):
            with self.subTest(rotation_index_limit=omitted_key):
                with zipfile.ZipFile(archive, 'w') as output:
                    output.writestr('YeManCC-export-manifest.txt',
                                    f'processId=37\nexportOperation={json.dumps(operation)}\n')
                    output.writestr('native-lifecycle.log.1', ''.join(json.dumps(row) + '\n' for row in
                                    (returned, terminal(returned, 6), first_wait, first_end)))
                    output.writestr(member, ''.join(json.dumps(row) + '\n' for row in
                                    (queue_row, work, next_wait, *(dict(extra, edge=100+i) for i in range(9)))))
                audit = audit_zip(archive, {'baseEvents': ['native-foreground-isolation']})
                for expanded in (False, True):
                    handoffs = isolation_return_handoff_archive_context(audit, operation, expand_return_edges=expanded)
                    candidate, = handoffs['adjacentRotationContinuationCandidatesV1']
                    self.assertNotIn('nextWait', candidate)
                    coverage = handoffs['isolationReturnProgressCoverageV1']
                    self.assertEqual(coverage['state'], 'index-coverage-incomplete')
                    self.assertEqual(coverage[omitted_key], 2 if extra is next_wait else 1)

        for submission, expected_stage, expected_check in (
                ('enqueued', 'work-entry-unobserved', 'locate-queue-to-work-entry-receipt'),
                ('coalesced', 'work-entry-unobserved', 'locate-queue-to-work-entry-receipt'),
                ('refused', 'queue-refused', 'review-queue-refusal')):
            with self.subTest(queue_only=submission):
                with zipfile.ZipFile(archive, 'w') as output:
                    output.writestr('YeManCC-export-manifest.txt',
                                    f'processId=37\nexportOperation={json.dumps(operation)}\n')
                    output.writestr('native-lifecycle.log.1', ''.join(json.dumps(row) + '\n' for row in
                                    (returned, terminal(returned, 6), first_wait, first_end)))
                    output.writestr(member, json.dumps(dict(queue_row, queueSubmission=submission)) + '\n')
                audit = audit_zip(archive, {'baseEvents': ['native-foreground-isolation']})
                handoffs = isolation_return_handoff_archive_context(audit, operation)
                context = isolation_return_gap_clock_context(handoffs, strict_return_clock)
                decision = next_isolation_evidence(dict(report, win5ReturnGapOperatorClockContextV1=context))
                review = decision['adjacentRotationContinuationReviewV1']
                self.assertEqual(review['nextOrdinaryCheck'], expected_check)
                observed, = review['observations']
                self.assertEqual(observed['retainedContinuationStageV1']['state'], expected_stage)
                self.assertNotIn('workEntry', observed)
                self.assertFalse(review['sameQueuedItemProven'])

        with zipfile.ZipFile(archive, 'w') as output:
            output.writestr('YeManCC-export-manifest.txt',
                            f'processId=37\nexportOperation={json.dumps(operation)}\n')
            output.writestr(member, ''.join(json.dumps(row) + '\n' for row in
                [returned, *(dict(queue_row, previousHelperAttemptId=f'attempt-{i}') for i in range(129))]))
        audit = audit_zip(archive, {'baseEvents': ['native-foreground-isolation']})
        coverage = isolation_return_handoff_archive_context(audit, operation)['isolationReturnProgressCoverageV1']
        self.assertEqual(coverage['continuationRowsBeyondReceiptLimit'], 1)
        self.assertEqual(coverage['state'], 'index-coverage-incomplete')

    def test_isolation_handoff_archive_listing_is_bounded_and_writer_scoped(self):
        from check_win5_isolation_field import isolation_return_handoff_archive_context
        op=dict(writerPid=37,writerProcessCreation100ns='10',id='export-1')
        writer=dict(writerPid=37,writerProcessCreation100ns='10')
        handoff=dict(state='reported-isolation-terminal-before-distinct-return-wait')
        def entry(member,occurrence,w=writer):
            progress=dict(reportedExportWriter=w,rows=[dict(edge=35,powerGeneration=4,isolationToReturnHandoffV1=handoff)])
            return dict(file=member,archiveEntryOccurrence=occurrence,nativeForegroundConfigurationReturnProgress={
                        'native-foreground-isolation':progress})
        audit=dict(files=[entry('nested/native-lifecycle.log',0),entry('native-lifecycle.log',0,dict(writer,writerProcessCreation100ns='11')),
                          *[entry('native-lifecycle.log',i) for i in range(1,11)]],zipSha256='b'*64,
                   memberReadCoverageComplete=False,crcFirstBadEntry=None)
        projected=isolation_return_handoff_archive_context(audit,op)
        self.assertEqual([x['archiveEntryOccurrence'] for x in projected['observations']],list(range(1,9)))
        self.assertEqual(projected['listedHandoffsOmitted'],2)
        self.assertFalse(projected['memberReadCoverageComplete'])
        read_complete = dict(audit, memberReadCoverageComplete=True)
        coverage = isolation_return_handoff_archive_context(read_complete, op)['isolationReturnProgressCoverageV1']
        self.assertEqual(coverage['listedHandoffsOmitted'], 2)
        expanded = isolation_return_handoff_archive_context(read_complete, op, expand_return_edges=True)
        self.assertEqual([row['archiveEntryOccurrence'] for row in expanded['observations']], list(range(1, 11)))
        self.assertEqual(expanded['listedHandoffsOmitted'], 0)
        self.assertEqual(expanded['isolationReturnProgressCoverageV1']['state'], 'no-index-limit-reported')
        self.assertEqual(coverage['state'], 'index-coverage-incomplete')
        for item in audit['files'][2:]:
            progress = item['nativeForegroundConfigurationReturnProgress']['native-foreground-isolation']
            progress['continuationWithoutIndexedReturnV1'] = dict(witnesses=[], rowsOmitted=1)
        coverage = isolation_return_handoff_archive_context(read_complete, op)['isolationReturnProgressCoverageV1']
        self.assertEqual(coverage['unanchoredMembersOmitted'], 2)
        self.assertEqual(coverage['unanchoredWitnessesOmitted'], 8)
        self.assertIsNone(isolation_return_handoff_archive_context(dict(audit,crcFirstBadEntry='native-lifecycle.log'),op))
        self.assertIsNone(isolation_return_handoff_archive_context(
            dict(audit,memberReadCoverageComplete=True),dict(op,writerProcessCreation100ns='12')))
        self.assertEqual(projected['isolationReturnProgressCoverageV1']['state'],'index-coverage-incomplete')

    def test_trigger_samples_across_rotation_skip_other_writers_and_partial_tail(self):
        from check_win5_isolation_field import isolation_unwindowed_receipts
        from log_lane_audit import audit_zip
        from verify_log_decision_summary import verify_input_capture_sample_writers
        op = dict(schema=1, id='37-400-1', ordinal='1', startedTickMs='400', writerPid=37,
                  writerProcessCreation100ns='10', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        row = dict(kind='sample', writerPid=37, writerProcessCreation100ns='10', connected=True, lt=0, rt=0)
        archive = self.path.with_suffix('.zip')
        rotated = [dict(row, lt=6), dict(row, rt=7), dict(row, lt=255, rt=1), dict(row, lt=False),
                   dict(row, rt=256), dict(row, connected=False, lt=2), dict(row, writerProcessCreation100ns='11', lt=3)]
        payload = ''.join(json.dumps(r) + '\r\n' for r in rotated).encode()
        with zipfile.ZipFile(archive, 'w') as z:
            z.writestr('YeManCC-export-manifest.txt', f'processId=37\nexportOperation={json.dumps(op)}\n')
            z.writestr('input-capture.jsonl', json.dumps(row) + '\n' + json.dumps(dict(row, rt=8)))
            z.writestr('input-capture.jsonl.prev', payload)
            z.writestr('sub/input-capture.jsonl', payload)
        a = audit_zip(archive, {'baseEvents': []})
        view = isolation_unwindowed_receipts(a, op)['win5InputCaptureArchiveContextV1']
        samples = {m['member']: m['exportWriterTriggerSamplesV1'] for m in view['members']}
        self.assertEqual(len(samples), 2)
        self.assertEqual(samples['input-capture.jsonl']['rowsByState'], {'both-zero': 1})
        rotated_view = samples['input-capture.jsonl.prev']
        self.assertEqual(rotated_view['rowsByState'], {'lt-only': 1, 'rt-only': 1, 'both-nonzero': 1,
                                                      'disconnected': 1, 'unqualified': 2})
        loc = rotated_view['firstNonzeroByState']['both-nonzero']
        self.assertEqual(loc['line'], 3)
        raw = payload[loc['byteOffset']:loc['byteOffset'] + loc['byteLength']]
        self.assertEqual(hashlib.sha256(raw).hexdigest(), loc['rawLineSha256'])
        report = dict(archives=[a])
        self.assertEqual(verify_input_capture_sample_writers(report, [archive])['countsByState'], {'verified': 1})
        loc['lt'] = 0
        self.assertEqual(verify_input_capture_sample_writers(report, [archive])['countsByState'],
                         {'input-capture-projection-mismatch': 1})

    def test_input_recovery_distinguishes_serial_and_commit_from_resume_notifications(self):
        from check_win5_isolation_field import isolation_unwindowed_receipts
        from log_lane_audit import audit_zip
        operation = dict(schema=1, id='37-400-1', ordinal='1', startedTickMs='400', writerPid=37,
                         writerProcessCreation100ns='10', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        row = dict(event='power-input-recovery-settled', pid=37, writerProcessCreation100ns='10',
                   powerGeneration=9367, generation=9367, powerLifecycle='ready', time='2026-12-13T17:18:41.437',
                   suspendSerial=7, resumeCommitTickMs=3166828, clock='windows-boot-tick-ms',
                   retainedWriter=True, inputReady=True, rawRegistrationSucceeded=True,
                   physicalReportRecoveryProven=False, gameInputRecoveryProven=False)
        other = dict(row, suspendSerial=8, resumeCommitTickMs=3205421, rawRegistrationSucceeded=False)
        notification = dict(event='power-resume-notification', pid=37, writerProcessCreation100ns='10',
                            work=1, powerGeneration=9367, powerLifecycle='resuming', reason='resume-awaiting-classification')
        archive = self.path.with_suffix('.zip')
        def lines(*items):
            return ''.join(json.dumps(item) + '\n' for item in items)
        with zipfile.ZipFile(archive, 'w') as z:
            z.writestr('YeManCC-export-manifest.txt', f'processId=37\nexportOperation={json.dumps(operation)}\n')
            z.writestr('native-lifecycle.log.1', lines(notification, notification, row, dict(row, writerProcessCreation100ns='11')))
            z.writestr('native-lifecycle.log', lines(row, other, dict(other, resumeCommitTickMs=3205422),
                       dict(row, inputReady=False), dict(row, suspendSerial=True), dict(row, resumeCommitTickMs=0),
                       dict(row, gameInputRecoveryProven=True), dict(row, clock='unknown'), dict(row, powerGeneration=9368)))
            z.writestr('native-detail.log', lines(row, notification))
            z.writestr('nested/native-lifecycle.log', lines(row, notification))
        a = audit_zip(archive, {'baseEvents': ['power-resume-notification', 'power-input-recovery-settled']})
        view = isolation_unwindowed_receipts(a, operation)['relatedExportEvidenceV1']['inputRecoveryCommitEvidenceV1']
        self.assertEqual(view['notificationRows'], 2)
        self.assertEqual(view['settledRows'], 10)
        self.assertEqual(view['generationMismatchRows'], 1)
        self.assertEqual(view['invalidRows'], 4)
        self.assertEqual(view['distinctCommitKeys'], 3)
        self.assertFalse(view['physicalRecoveryProven'] or view['gameInputRecoveryProven'])
        first, second, third = view['commits']
        self.assertEqual((first['generation'], first['suspendSerial'], first['rows']), (9367, 7, 3))
        self.assertEqual(first['state'], 'conflicting-outcomes')
        self.assertEqual(first['conflict']['rawLineLocationV1']['line'], 4)
        self.assertEqual(second['suspendSerial'], 8)
        self.assertTrue(second['example']['inputReady'])
        self.assertFalse(second['example']['rawRegistrationSucceeded'])
        self.assertEqual(third['resumeCommitTickMs'], 3205422)
        self.assertEqual(third['example']['rawLineLocationV1']['rawLineSha256'],
                         hashlib.sha256(lines(dict(other, resumeCommitTickMs=3205422)).encode()).hexdigest())

    def test_desktop_hud_receipts_do_not_borrow_gamepad_or_another_generation_paint(self):
        from check_win5_isolation_field import isolation_unwindowed_receipts
        from log_lane_audit import audit_zip
        op = dict(schema=1, id='37-400-1', ordinal='1', startedTickMs='400', writerPid=37,
                  writerProcessCreation100ns='10', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        row = dict(event='desktop-hud-event', pid=37, writerProcessCreation100ns='10',
                   powerGeneration=7, time='2026-12-13T17:19:23.890')
        def event(stage, hud_id, visible=False):
            return dict(row, hudEvent='desktopHud.' + stage, hud=dict(
                id=hud_id, ready=stage != 'closed', armed=visible, visible=visible,
                seq=int(visible), visibilityRevision=1, reason='active' if visible else 'renderer-ready'))
        ready, close = event('ready', 8), event('closed', 8)
        close['hud']['reason'] = 'explicit-close'
        close['time'] = '2026-12-13T17:19:23.925'
        paint = event('painted', 8, True)
        bad = dict(paint, hud=dict(paint['hud'], visible=1))
        gamepad = dict(row, event='monitor-gamepad-display', stage='first-frame', carrier='composition', scope=[7, 2, 3])
        archive = self.path.with_suffix('.zip')
        for detail in (False, True):
            with self.subTest(detail=detail):
                with zipfile.ZipFile(archive, 'w') as z:
                    z.writestr('YeManCC-export-manifest.txt', f'processId=37\nexportOperation={json.dumps(op)}\n')
                    z.writestr('native-lifecycle.log', ''.join(json.dumps(r) + '\n' for r in (
                        gamepad, ready, close, event('ready', 11), event('visibility', 11, True),
                        dict(close, hud=dict(close['hud'], id=12, closeTriggerV1='frame-rejected')),
                        dict(close, hud=dict(close['hud'], id=13, closeTriggerV1='private text')),
                        dict(close, hud=dict(close['hud'], id=14, reason='renderer-close', closeTriggerV1='output-switch')))))
                    z.writestr('native-lifecycle.log.1', json.dumps(dict(ready, powerGeneration=6)) + '\n')
                    z.writestr('nested/native-detail.log', json.dumps(paint) + '\n')
                    if detail:
                        z.writestr('native-detail.log.1', ''.join(json.dumps(r) + '\n' for r in (
                            dict(paint, powerGeneration=6), dict(paint, writerProcessCreation100ns='11'),
                            bad, event('painted', 11, True))))
                a = audit_zip(archive, {'baseEvents': ['desktop-hud-event', 'monitor-gamepad-display']})
                related = isolation_unwindowed_receipts(a, op)['relatedExportEvidenceV1']
                view = related['desktopHudReceiptsV1']
                groups = {(g['powerGeneration'], g['hudId']): g for g in view['groups']}
                self.assertFalse(view['screenVisibilityProven'])
                self.assertEqual(groups[7, 8]['rowsByStage'], {'ready': 1, 'closed': 1})
                self.assertEqual(groups[7, 8]['examples']['closed']['reason'], 'explicit-close')
                self.assertEqual(groups[7, 8]['reportedCloseTriggersV1'], {'not-reported': 1})
                self.assertEqual(groups[7, 12]['examples']['closed']['reportedCloseTriggerV1'], 'frame-rejected')
                self.assertEqual(groups[7, 13]['reportedCloseTriggersV1'], {'unverified': 1})
                self.assertNotIn('private text', json.dumps(view))
                self.assertNotIn('reportedCloseTriggersV1', groups[7, 14])
                self.assertEqual(view['unexpectedCloseTriggerRows'], 1)
                self.assertEqual(groups[7, 11]['rowsByStage']['visibility'], 1)
                self.assertEqual(view['laneCoverage']['detail'], 'retained-members-parsed' if detail
                                 else 'no-root-native-detail-member')
                if detail:
                    self.assertEqual(view['invalidRows'], 1)
                    self.assertEqual(groups[6, 8]['rowsByStage']['painted'], 1)
                    loc = groups[7, 11]['examples']['painted']['rawLineLocationV1']
                    self.assertEqual((loc['member'], loc['line']), ('native-detail.log.1', 4))
                    with zipfile.ZipFile(archive) as z:
                        raw = z.read(loc['member']).splitlines(keepends=True)[3]
                    self.assertEqual(hashlib.sha256(raw).hexdigest(), loc['rawLineSha256'])
                else:
                    self.assertNotIn('painted', groups[7, 11]['rowsByStage'])

    def test_desktop_hud_ambiguous_rotation_wrong_lane_and_index_limit(self):
        import warnings
        from log_lane_audit import audit_zip
        op = dict(schema=1, id='37-400-1', ordinal='1', startedTickMs='400', writerPid=37,
                  writerProcessCreation100ns='10', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        ready = dict(event='desktop-hud-event', pid=37, writerProcessCreation100ns='10', powerGeneration=7,
                     hudEvent='desktopHud.ready', hud=dict(id=1, ready=True, armed=False, visible=False,
                                                         seq=0, visibilityRevision=0))
        painted = dict(ready, hudEvent='desktopHud.painted', hud=dict(ready['hud'], seq=1, visible=True))
        archive = self.path.with_suffix('.zip')
        with zipfile.ZipFile(archive, 'w') as z:
            z.writestr('YeManCC-export-manifest.txt', f'processId=37\nexportOperation={json.dumps(op)}\n')
            z.writestr('native-lifecycle.log', ''.join(json.dumps(dict(ready, hud=dict(ready['hud'], id=i))) + '\n'
                                                        for i in range(1, 66)) + json.dumps(painted) + '\n')
            z.writestr('native-detail.log', json.dumps(ready) + '\n')
            with warnings.catch_warnings():
                warnings.simplefilter('ignore', UserWarning)
                for _ in range(2):
                    z.writestr('native-detail.log.1', json.dumps(painted) + '\n')
        a = audit_zip(archive, {'baseEvents': ['desktop-hud-event']})
        view = a['commonEvidence']['desktopHudReceiptsV1']
        self.assertEqual(view['laneCoverage']['detail'], 'duplicate-root-members')
        self.assertEqual((view['rowsOverGroupLimit'], view['wrongLaneRows']), (1, 2))
        self.assertEqual(len(view['groups']), 64)
        self.assertEqual(view['groups'][0]['rowsByStage'], {'ready': 1})

    def test_related_mouse_evidence_separates_no_request_stage_from_missing_identity(self):
        from check_win5_isolation_field import isolation_unwindowed_receipts
        from log_lane_audit import audit_zip, lane_audit_decision_summary
        from verify_log_decision_summary import verify_mouse_pending_requests
        operation = dict(schema=1, id='37-400-1', ordinal='1', startedTickMs='400', writerPid=37,
                         writerProcessCreation100ns='10', scope='admitted-ordinary-log-export;diagnostic-correlation-only')
        base = dict(event='mouse-mode-context', pid=37, writerProcessCreation100ns='10', provider='ymcc',
                    backend='ymcc', ok=True, on=False, stateKnown=False, desktopInputPending=True,
                    reason='desktop_exclusive_input_pending')
        attached = dict(base, desktopMousePendingRequestV1=dict(requestSequence=1, requestPowerGeneration=4,
                                                               stage='waiting'))
        detached = dict(base, desktopMouseNoRequestStageV1='admission-changed')
        archive = self.path.with_suffix('.zip')
        for case, rows in (
                ('no-request-attached', [detached]),
                ('identified-and-no-request-attached', [detached, attached]),
                ('partial-request-identity', [detached, attached, base,
                    dict(attached, desktopMouseNoRequestStageV1='waiting'),
                    dict(base, desktopMouseNoRequestStageV1=['untrusted']),
                    dict(detached, cachedWindowSample=True), dict(detached, stateKnown=True)])):
            with self.subTest(identity=case):
                with zipfile.ZipFile(archive, 'w') as output:
                    output.writestr('YeManCC-export-manifest.txt',
                                    f'processId=37\nexportOperation={json.dumps(operation)}\n')
                    output.writestr('native-lifecycle.log', ''.join(json.dumps(r) + '\n' for r in rows))
                    output.writestr('native-lifecycle.log.1', json.dumps(dict(base,
                        desktopMouseNoRequestStageV1='initial-route-not-ready')) + '\n' +
                        json.dumps(dict(detached, writerProcessCreation100ns='11')) + '\n')
                    output.writestr('native-detail.log', json.dumps(detached) + '\n')
                audit = audit_zip(archive, {'baseEvents': ['mouse-mode-context']})
                field = 'mousePendingRequestEvidenceV1'
                summary = isolation_unwindowed_receipts(audit, operation)['relatedExportEvidenceV1'][field]
                self.assertEqual(summary['countsByWriterRelation']['export-writer']['no-request-attached'], 2)
                self.assertEqual(summary['noRequestStagesByWriterRelationV1'], {
                    'export-writer': {'admission-changed': 1, 'initial-route-not-ready': 1},
                    'same-pid-other-birth': {'admission-changed': 1}})
                report = dict(archives=[audit], laneAuditDecisionSummary=lane_audit_decision_summary([audit], {}))
                replay = verify_mouse_pending_requests(report, [archive])
                self.assertEqual(replay['countsByState'], {'verified': 1})
                cross = replay['crossRotationByArchiveSha256'][audit['zipSha256']]
                coverage = cross['exportWriterRequestIdentityCoverageV1']
                self.assertEqual(coverage['state'], case)
                self.assertEqual(coverage['noRequestAttachedRows'], 2)
                self.assertEqual(coverage['retainedRows'], len(rows) + 1)
                self.assertEqual(coverage['invalidRows'], 4 if len(rows) > 2 else 0)
                self.assertEqual(coverage['unreportedRows'], 1 if len(rows) > 2 else 0)
                self.assertEqual(cross['indexedWaitingMultiplicityV1']['requestsWithWaiting'], int(attached in rows))
                view = next(m[field] for m in audit['files'] if m['file'] == 'native-lifecycle.log')
                first = view['witnesses'][0]
                self.assertEqual(first['noRequestStage'], 'admission-changed')
                self.assertEqual(first['rawLineLocationV1']['line'], 1)
                first['noRequestStage'] = 'request-replaced'
                self.assertEqual(verify_mouse_pending_requests(report, [archive])['countsByState'],
                                 {'request-member-projection-mismatch': 1})

    def test_return_only_has_separate_budget_and_requires_a_qualified_series(self):
        from check_win5_isolation_field import isolation_return_handoff_archive_context
        writer = dict(writerPid=37, writerProcessCreation100ns='10')
        series = dict(returnContinuationWithoutNextWaitV1=dict(queueSubmission='enqueued'))
        def row(edge, evidence):
            return dict(powerGeneration=4, edge=edge, configurationReturn=dict(line=edge),
                        portRefreshSeriesEvidence=evidence)
        def entry(name, identity, rows):
            return dict(file=name, archiveEntryOccurrence=0, nativeForegroundConfigurationReturnProgress={
                'native-foreground-isolation': dict(reportedExportWriter=identity, rows=rows)})
        valid = [row(i, series) for i in range(1, 10)]
        regular = dict(row(10, series), isolationToReturnHandoffV1=dict(state='reported'))
        excluded = [entry('nested/native-lifecycle.log', writer, valid),
                    entry('native-lifecycle.log.1', dict(writer, writerProcessCreation100ns='11'), valid),
                    entry('native-detail.log', writer, valid),
                    entry('native-lifecycle.log.2', writer, [row(11, dict(interTargetReceiptGapsV1=dict(gaps=[])))])]
        audit = dict(files=excluded, memberReadCoverageComplete=True, crcFirstBadEntry=None, zipSha256='b'*64)
        self.assertIsNone(isolation_return_handoff_archive_context(audit, writer))
        audit['files'].append(entry('native-lifecycle.log', writer, valid + [regular]))
        self.assertIsNone(isolation_return_handoff_archive_context(dict(audit, crcFirstBadEntry='bad'), writer))
        bounded = isolation_return_handoff_archive_context(audit, writer)
        self.assertEqual(len(bounded['returnSeriesWithoutHandoffV1']), 8)
        self.assertEqual([h['leaseEdge'] for h in bounded['observations']], [10])
        self.assertEqual(bounded['listedHandoffsOmitted'], 0)
        coverage = bounded['isolationReturnProgressCoverageV1']
        self.assertEqual(coverage['state'], 'index-coverage-incomplete')
        self.assertEqual(coverage['returnSeriesWithoutHandoffOmitted'], 1)
        full = isolation_return_handoff_archive_context(audit, writer, expand_return_edges=True)
        self.assertEqual([r['leaseEdge'] for r in full['returnSeriesWithoutHandoffV1']], list(range(1, 10)))
        self.assertEqual(full['isolationReturnProgressCoverageV1']['state'], 'no-index-limit-reported')

    def test_isolation_handoff_missing_examples_exposes_same_writer_index_limits(self):
        from check_win5_isolation_field import isolation_return_handoff_archive_context
        writer=dict(writerPid=37,writerProcessCreation100ns='10')
        def entry(member, w, edges, beyond):
            return dict(file=member,archiveEntryOccurrence=0,nativeForegroundConfigurationReturnProgress={
                'native-foreground-isolation':dict(reportedExportWriter=w,rows=[],
                                                  edgesOmitted=edges,returnRowsBeyondEdgeLimit=beyond)})
        audit=dict(files=[entry('native-lifecycle.log',writer,3,0),entry('native-lifecycle.log.1',writer,0,5),
                          entry('nested/native-lifecycle.log',writer,20,20),
                          entry('native-lifecycle.log',dict(writer,writerProcessCreation100ns='11'),30,30)],
                   zipSha256='b'*64,memberReadCoverageComplete=True,crcFirstBadEntry=None)
        projected=isolation_return_handoff_archive_context(audit,writer)
        self.assertEqual(projected['observations'],[])
        self.assertEqual(projected['isolationReturnProgressCoverageV1'],dict(
            state='index-coverage-incomplete',edgesOmitted=3,returnRowsBeyondEdgeLimit=5))
        self.assertFalse(projected['operatorWindowApplied'])
        self.assertFalse(projected['physicalReturnProven'])
        self.assertFalse(projected['gameConsumptionProven'])
        self.assertIsNone(isolation_return_handoff_archive_context(dict(audit,files=[]),writer))

    def test_overlay_ipc_review_uses_targeted_low_lane_without_attributing_a_press(self):
        from check_win5_isolation_field import next_isolation_evidence
        note, times = self.load()
        report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True, admissionWindowV1=self.window,
                      operatorCycleV1=dict(operatorObservationV1=operator_observation(note, times, self.export)))
        low = dict(lane='low', windowRelation='in-window', line=7,
                   sameWindowActionContext=dict(state='matched-reported-key'))
        unknown = dict(lane='low', windowRelation='unqualified-time', line=9)
        detail = dict(lane='detail', windowRelation='in-window', line=11)
        ipc = dict(state='targeted-retained-rows-reviewed', witnesses=[low, unknown, detail],
                   retainedRowsByLane={'low': {'in-window': 2, 'unqualified-time': 1, 'outside-window': 12},
                                       'detail': {'in-window': 10}},
                   mainTargetUnavailableRowsByLane={'low': {'in-window': 1, 'outside-window': 12},
                                                   'detail': {'in-window': 10}})
        key = 'overlayLowIpcFailureReviewV1'
        result = next_isolation_evidence(dict(report, gamepadIpcFailureContextV1=ipc))
        self.assertEqual(result['highFrequency'], 'keep-off')
        self.assertEqual(result['state'], 'review-existing-low-gamepad-ipc-before-recapture')
        self.assertEqual((result[key]['retainedInWindowRows'], result[key]['retainedRowsWithUnqualifiedTime']), (2, 1))
        self.assertEqual(result[key]['witnesses'], [low, unknown])
        self.assertEqual(result[key]['mainTargetUnavailableLowRowsV1'], dict(inWindow=1, unqualifiedTime=0))
        self.assertFalse(result[key]['provesOperatorPressOrTargetFailure'])
        for delta in (dict(state='selected-witnesses-reviewed'),
                      dict(retainedRowsByLane={'low': {'outside-window': 12}, 'detail': {'in-window': 10}})):
            choice = next_isolation_evidence(dict(report, gamepadIpcFailureContextV1=dict(ipc, **delta)))
            self.assertNotIn(key, choice)
            self.assertNotEqual(choice['state'], 'review-existing-low-gamepad-ipc-before-recapture')

        refusal = dict(rowsByLaneAndWindow={'resident': {'in-window': {'window-hidden': 1}}}, residentSamples=[])
        for phase, eligible in (('between-baselinePress-and-overlayOpen', False),
                                ('between-overlayClose-and-returnPress', False),
                                ('same-local-label-as-overlayPress', True), ('unqualified-local-time', True)):
            with self.subTest(phase=phase):
                witness = dict(low, operatorClockRelation=phase, event='ipc-response-gamepad-main-target-unavailable')
                timed_ipc = dict(ipc, operatorClockCompared=True,
                    lowRowsByOperatorClockV1={phase: dict(rows=1, mainTargetUnavailable=1)},
                    lowOperatorClockWitnessesV1=[witness])
                choice = next_isolation_evidence(dict(report, gamepadIpcFailureContextV1=timed_ipc,
                    gamepadUiRefusalWindowV1=refusal))
                self.assertEqual(choice['state'], 'review-existing-low-gamepad-ipc-before-recapture' if eligible
                                 else 'review-existing-native-ui-admission-before-recapture')
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertEqual(choice.get(key, {}).get('witnesses'), [witness] if eligible else None)
                rejected = dict(witness, rejectionReason='main-target-shape')
                malformed_ipc = dict(ipc, operatorClockCompared=True,
                    retainedRowsByLane={'low': {}, 'detail': {}},
                    rejectedRowsByLaneAndWindowV1={'low': {'in-window': {'main-target-shape': 1}}},
                    lowRejectedRowsByOperatorClockV1={phase: {'main-target-shape': 1}},
                    lowRejectedOperatorClockSamplesV1=[rejected])
                choice = next_isolation_evidence(dict(report, gamepadIpcFailureContextV1=malformed_ipc))
                self.assertNotIn(key, choice)
                review = choice.get('overlayLowIpcRejectedReviewV1', {})
                self.assertEqual(review.get('rawRowSamplesV1'), [rejected] if eligible else None)
                self.assertEqual(choice['state'] == 'review-unqualified-low-gamepad-ipc-before-recapture', eligible)
                self.assertEqual(choice['highFrequency'], 'keep-off')

    def test_joined_overlay_only_failure_surfaces_specific_low_ipc_review(self):
        from check_win5_isolation_field import next_isolation_evidence
        note, times = self.load()
        observations = operator_observation(note, times, self.export)
        for row in observations['phaseObservationsV1']['rows']:
            if row['symptom'] != 'ymcc-did-not-respond-in-overlay':
                row['symptom'] = None
        cycle = dict(retainedOverlayJoinV1='anchors-and-worker-retained',
                     nativeVirtualOffReproductionV1={'state': 'operator-off-and-worker-observed-disabled'},
                     operatorObservationV1=observations)
        report = dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                      admissionWindowV1=self.window, operatorCycleV1=cycle)
        targeted = dict(state='targeted-retained-rows-reviewed')
        for ipc, expected in (
                (dict(targeted, retainedRowsByLane={'low': {'in-window': 1}},
                      rejectedRowsByLaneAndWindowV1={'low': {'in-window': {'main-target-shape': 1}}}),
                 'review-existing-low-gamepad-ipc-before-recapture'),
                (dict(targeted, rejectedRowsByLaneAndWindowV1={'low': {'in-window': {'main-target-shape': 1}}}),
                 'review-unqualified-low-gamepad-ipc-before-recapture'),
                (dict(targeted, retainedRowsByLane={'low': {'outside-window': 1}, 'detail': {'in-window': 1}}),
                 'review-low-frequency-boundary-before-adding-detail')):
            with self.subTest(expected=expected):
                choice = next_isolation_evidence(dict(report, gamepadIpcFailureContextV1=ipc))
                self.assertEqual(choice['state'], expected)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
                self.assertIn('ymccOverlayInputReviewV1', choice)

    def test_native_ui_refusals_distinguish_qualified_rows_from_format_issues(self):
        from check_win5_isolation_field import next_isolation_evidence
        note, times = self.load()
        observations = operator_observation(note, times, self.export)
        for row in observations['phaseObservationsV1']['rows']:
            if row['symptom'] != 'ymcc-did-not-respond-in-overlay':
                row['symptom'] = None
        for joined in (False, True):
            cycle = dict(retainedOverlayJoinV1='anchors-and-worker-retained' if joined else 'not-evaluated',
                         nativeVirtualOffReproductionV1={'state': 'operator-off-and-worker-observed-disabled'},
                         operatorObservationV1=observations)
            for counts, qualified, expected in (
                    ({'window-hidden': 2, 'lane-mismatch': 1}, 2, 'review-existing-native-ui-admission-before-recapture'),
                    ({'unqualified-receipt': 3}, 0, 'review-unqualified-native-ui-admission-before-recapture')):
                with self.subTest(joined=joined, qualified=qualified):
                    refusal = dict(rowsByLaneAndWindow={'resident': {'in-window': counts}}, residentSamples=[])
                    choice = next_isolation_evidence(dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                        admissionWindowV1=self.window, operatorCycleV1=cycle, gamepadUiRefusalWindowV1=refusal))
                    self.assertEqual(choice['state'], expected)
                    self.assertEqual(choice['highFrequency'], 'keep-off')
                    review = choice['overlayNativeUiRefusalReviewV1']
                    self.assertEqual(review['qualifiedRefusalRows'], qualified)
                    self.assertFalse(review['provesPressOrDelivery'])

    def test_next_evidence_keeps_high_frequency_off_until_specific_linked_disagreement(self):
        from check_win5_isolation_field import native_low_snapshot_gaps, next_isolation_evidence
        note,times=self.load()
        report=dict(fieldIdentity=self.export, archiveReadCoverageComplete=True,
                    admissionWindowV1=self.window)
        self.assertEqual(next_isolation_evidence(report)['highFrequency'],'keep-off')
        clock = dict(indexedWorkerClockGroupsV1=[dict(reason='initial-predicate-passed',
            operatorClockRelation='between-overlayOpen-and-overlayPress')], indexedLeaseClockGroupsV1=[])
        cycle=dict(retainedOverlayJoinV1='anchors-and-worker-retained',
                   nativeVirtualOffReproductionV1={'state':'operator-off-and-worker-observed-disabled'},
                   operatorObservationV1=operator_observation(note,times,self.export),retainedReceiptClockV1=clock)
        report['operatorCycleV1']=cycle
        rows=cycle['operatorObservationV1']['phaseObservationsV1']['rows']
        rows[-1]['symptom']='game-did-not-respond-after-close'
        for label in ('same-local-label-as-overlayPress','between-overlayPress-and-overlayClose','unqualified-local-time'):
            clock['indexedLeaseClockGroupsV1']=[dict(phase='config-cycle-accepted',operatorClockRelation=label)]
            self.assertEqual(next_isolation_evidence(report)['highFrequency'],'keep-off')
        clock['indexedLeaseClockGroupsV1']=[dict(phase='config-cycle-accepted',
            operatorClockRelation='between-overlayOpen-and-overlayPress'),dict(phase='restored',
            operatorClockRelation='between-overlayClose-and-returnPress')]
        decision=next_isolation_evidence(report)
        self.assertEqual(decision['detailWindows'],['overlay-input-leak','post-close-input-return'])
        self.assertFalse(decision['physicalOutcomeProven'] or decision['changesIsolationPolicy'])
        coverage = dict(state='index-coverage-incomplete', continuationRowsBeyondReceiptLimit=1)
        capped = dict(report, win5IsolationReturnHandoffArchiveContextV1=dict(isolationReturnProgressCoverageV1=coverage))
        choice = next_isolation_evidence(capped)
        self.assertEqual(choice['detailWindows'], ['overlay-input-leak'])
        self.assertEqual(choice['postCloseDetailDeferredV1']['coverage'], coverage)
        only_return = dict(cycle, operatorObservationV1=dict(phaseObservationsV1=dict(rows=[rows[-1]])))
        for unrelated in (False, True):
            relations = dict(terminal='before-overlayClose' if unrelated else 'between-overlayClose-and-returnPress',
                             queue='overlaps-local-label-of-returnPress')
            timing = dict(adjacentRotationContinuationClockV1=[dict(operatorClockRelations=relations)])
            boundary_report = dict(report, win5ReturnGapOperatorClockContextV1=timing)
            choice = next_isolation_evidence(boundary_report)
            if unrelated:
                self.assertEqual(choice['detailWindows'], ['overlay-input-leak', 'post-close-input-return'])
                self.assertNotIn('returnContinuationBoundaryReviewV1', choice)
            else:
                self.assertEqual(choice['detailWindows'], ['overlay-input-leak'])
                self.assertEqual(choice['returnContinuationBoundaryReviewV1']['examples'], [relations])
                choice = next_isolation_evidence(dict(boundary_report, operatorCycleV1=only_return))
                self.assertEqual(choice['state'], 'review-return-continuation-clock-boundary-before-sampling')
                self.assertEqual(choice['highFrequency'], 'keep-off')
        choice = next_isolation_evidence(dict(capped, operatorCycleV1=only_return))
        self.assertEqual(choice['state'], 'resolve-low-frequency-return-continuation-index-before-sampling')
        self.assertEqual(choice['highFrequency'], 'keep-off')
        for key in ('edgesOmitted', 'returnRowsBeyondEdgeLimit', 'listedHandoffsOmitted',
                    'unanchoredMembersOmitted', 'unanchoredWitnessesOmitted',
                    'unanchoredWaitRowsOmitted', 'unanchoredCloseRowsOmitted', 'returnSeriesWithoutHandoffOmitted'):
            index = dict(state='index-coverage-incomplete', **{key: 1})
            handoff = dict(isolationReturnProgressCoverageV1=index)
            choice = next_isolation_evidence(dict(report, win5IsolationReturnHandoffArchiveContextV1=handoff))
            self.assertEqual(choice['postCloseDetailDeferredV1']['coverage'], index)
            self.assertEqual(choice['detailWindows'], ['overlay-input-leak'])
            choice = next_isolation_evidence(dict(report, operatorCycleV1=only_return,
                                                  win5IsolationReturnHandoffArchiveContextV1=handoff))
            self.assertEqual(choice['state'], 'resolve-low-frequency-return-continuation-index-before-sampling')
            self.assertEqual(choice['highFrequency'], 'keep-off')
        for stage, expected_check in (
                ('queue-refused', 'review-queue-refusal'),
                ('work-entry-unobserved', 'locate-queue-to-work-entry-receipt'),
                ('next-wait-unobserved', 'locate-work-entry-to-next-wait-receipt'),
                ('queue-refused-later-work-and-next-wait-observed', 'identify-later-work-trigger-after-queue-refusal'),
                ('queue-work-entry-and-next-wait-observed', None),
                ('queue-receipt-unobserved', None)):
            with self.subTest(same_member_stage=stage):
                observation = dict(member='native-lifecycle.log', archiveEntryOccurrence=0,
                    leaseEdge=35, powerGeneration=4, previousTerminalClockRelation='between-overlayClose-and-returnPress',
                    retainedContinuationStageV1=dict(state=stage))
                timing = dict(observations=[observation])
                candidate = dict(report, win5ReturnGapOperatorClockContextV1=timing)
                choice = next_isolation_evidence(candidate)
                if expected_check is None:
                    self.assertEqual(choice['detailWindows'], decision['detailWindows'])
                    continue
                self.assertEqual(choice['postCloseDetailDeferredV1']['nextStep'], expected_check)
                self.assertEqual(choice['detailWindows'], ['overlay-input-leak'])
                choice = next_isolation_evidence(dict(candidate, operatorCycleV1=only_return))
                self.assertEqual(choice['state'], 'review-retained-return-continuation-before-sampling')
                self.assertEqual(choice['highFrequency'], 'keep-off')
        missing_queue = dict(observation, retainedContinuationStageV1=dict(state='queue-receipt-unobserved'))
        for poll_path, outcome, specialized, defer in (
                ('maintenance', 'reported-zero-exit', True, True),
                ('maintenance', 'reported-zero-exit', False, False),
                ('maintenance', 'reported-nonzero-exit', True, False),
                ('worker', 'reported-zero-exit', True, False),
                (None, 'reported-zero-exit', True, False)):
            with self.subTest(poll_path=poll_path, outcome=outcome, specialized=specialized):
                timed = dict(missing_queue, gap=dict(previousTerminalPollPathV1=poll_path,
                                                     previousTerminalOutcomeV1=outcome))
                candidate = dict(report, win5ReturnGapOperatorClockContextV1=dict(observations=[timed]))
                if specialized:
                    candidate['referenceReturnContinuationMarkersV1'] = dict(fieldReceiptsProven=False)
                choice = next_isolation_evidence(candidate)
                if defer:
                    self.assertEqual(choice['postCloseDetailDeferredV1']['nextStep'],
                                     'locate-terminal-to-queue-receipt')
                    self.assertEqual(choice['detailWindows'], ['overlay-input-leak'])
                    choice = next_isolation_evidence(dict(candidate, operatorCycleV1=only_return))
                    self.assertEqual(choice['state'], 'review-retained-return-continuation-before-sampling')
                    self.assertEqual(choice['highFrequency'], 'keep-off')
                else:
                    self.assertEqual(choice['detailWindows'], decision['detailWindows'])
        for relation in ('between-overlayClose-and-returnPress', 'after-exportRequested'):
            timing = dict(unmatchedContinuationClockV1=dict(witnesses=[
                dict(phase='return-continuation-work-entry', operatorClockRelation=relation)]))
            candidate = dict(report, win5ReturnGapOperatorClockContextV1=timing)
            choice = next_isolation_evidence(candidate)
            if relation == 'after-exportRequested':
                self.assertEqual(choice['detailWindows'], decision['detailWindows'])
                self.assertNotIn('postCloseDetailDeferredV1', choice)
                continue
            self.assertEqual(choice['detailWindows'], ['overlay-input-leak'])
            self.assertEqual(choice['postCloseDetailDeferredV1']['window'], 'post-close-input-return')
            only_return = dict(cycle, operatorObservationV1=dict(phaseObservationsV1=dict(rows=[rows[-1]])))
            choice = next_isolation_evidence(dict(candidate, operatorCycleV1=only_return))
            self.assertEqual(choice['state'], 'review-unmatched-return-continuation-before-sampling')
            self.assertEqual(choice['highFrequency'], 'keep-off')
            self.assertNotIn('detailWindows', choice)
        related = dict(operatorClockRelations=dict(terminal='between-overlayClose-and-returnPress',
            queue='between-overlayClose-and-returnPress', workEntry='between-returnPress-and-exportRequested'),
            workEntry={}, retainedContinuationStageV1=dict(state='next-wait-unobserved', queueSubmission='enqueued'))
        adjacent_timing = dict(adjacentRotationContinuationClockV1=[related])
        candidate = dict(report, win5ReturnGapOperatorClockContextV1=adjacent_timing)
        choice = next_isolation_evidence(candidate)
        self.assertEqual(choice['detailWindows'], ['overlay-input-leak'])
        self.assertEqual(choice['postCloseDetailDeferredV1']['nextStep'], 'locate-work-entry-to-next-wait-receipt')
        choice = next_isolation_evidence(dict(candidate, operatorCycleV1=only_return))
        self.assertEqual(choice['state'], 'review-adjacent-return-continuation-before-sampling')
        self.assertEqual(choice['highFrequency'], 'keep-off')
        complete = dict(member='native-lifecycle.log.1', archiveEntryOccurrence=0, leaseEdge=35,
                        powerGeneration=4, previousTerminalClockRelation='between-overlayClose-and-returnPress',
                        retainedContinuationStageV1=dict(state='queue-work-entry-and-next-wait-observed'),
                        visualDisappearanceRelationsV1=dict(queue='overlaps-local-label-of-overlayDisappeared'))
        unmatched = dict(witnesses=[dict(phase='return-continuation-work-entry',
                                       operatorClockRelation='between-returnPress-and-exportRequested')])
        for extra_timing, expected_state in (
                (adjacent_timing, 'review-adjacent-return-continuation-before-sampling'),
                (dict(unmatchedContinuationClockV1=unmatched), 'review-unmatched-return-continuation-before-sampling')):
            with self.subTest(other_return_evidence=expected_state):
                mixed = dict(extra_timing, observations=[complete])
                mixed_choice = next_isolation_evidence(dict(report, operatorCycleV1=only_return,
                    win5ReturnGapOperatorClockContextV1=mixed))
                self.assertEqual(mixed_choice['state'], expected_state)
                self.assertEqual(mixed_choice['highFrequency'], 'keep-off')
                same_member, = mixed_choice['returnContinuationReviewV1']['observations']
                self.assertEqual(same_member['visualDisappearanceRelationsV1'],
                                 complete['visualDisappearanceRelationsV1'])
        refused = dict(related, retainedContinuationStageV1=dict(
            state='queue-refused-later-work-observed-next-wait-unobserved', queueSubmission='refused'))
        adjacent_timing['adjacentRotationContinuationClockV1'].append(refused)
        choice = next_isolation_evidence(dict(candidate, operatorCycleV1=only_return))
        self.assertEqual(choice['postCloseDetailDeferredV1']['nextStep'],
                         'identify-later-work-trigger-after-queue-refusal')
        related['operatorClockRelations']['terminal'] = 'same-local-label-as-overlayClose'
        self.assertEqual(next_isolation_evidence(candidate)['detailWindows'], decision['detailWindows'])
        for visual, follow_up in (
                ('not-reported', 'collect-comparable-visual-disappearance-and-first-press'),
                ('minute-precision-only', 'collect-comparable-visual-disappearance-and-first-press'),
                ('missing-device-date-or-offset', 'collect-comparable-visual-disappearance-and-first-press'),
                ('offset-mismatch', 'collect-comparable-visual-disappearance-and-first-press'),
                ('outside-reported-close-to-export', 'collect-comparable-visual-disappearance-and-first-press'),
                ('missing-close-or-first-press', 'collect-comparable-visual-disappearance-and-first-press'),
                ('first-press-before-visual-disappearance', 'collect-clearly-after-visual-disappearance'),
                ('first-press-shares-visual-label', 'collect-clearly-after-visual-disappearance'),
                ('first-press-after-visual-disappearance', None)):
            with self.subTest(visual=visual):
                visual_cycle = dict(cycle, reportedOverlayDisappearanceV1={'state': visual})
                mixed = next_isolation_evidence(dict(report, operatorCycleV1=visual_cycle))
                if follow_up is None:
                    self.assertEqual(mixed['detailWindows'], ['overlay-input-leak', 'post-close-input-return'])
                    self.assertNotIn('followUpFirstPressV1', mixed)
                else:
                    self.assertEqual(mixed['detailWindows'], ['overlay-input-leak'])
                    self.assertEqual(mixed['followUpFirstPressV1']['state'], follow_up)
                    self.assertFalse(mixed['followUpFirstPressV1']['highFrequencyRequired'])
                    only_return = dict(visual_cycle, operatorObservationV1={
                        'phaseObservationsV1': {'rows': rows[-1:]}})
                    choice = next_isolation_evidence(dict(report, operatorCycleV1=only_return))
                    self.assertEqual(choice['state'], follow_up)
                    self.assertEqual(choice['highFrequency'], 'keep-off')
                    self.assertNotIn('detailWindows', choice)
                    self.assertFalse(choice['physicalOutcomeProven'])
        active = 'native-lifecycle.log'
        conflict = dict(state='counts-differ', staged={'invalidRows': 1}, retained={'invalidRows': 0})
        lane = dict(matchedSnapshotStagedParseComparison={'state': 'counts-agree'},
                    matchedSnapshotRotatedStagedParseComparisons={active + '.1': conflict,
                        active + '.2': {'state': 'not-comparable'}})
        for matched in (True, False):
            with self.subTest(snapshot_operation_matched=matched):
                retention = dict(snapshotOperationMatched=matched, lanes={active: lane})
                choice = next_isolation_evidence(dict(report, isolationRetentionContextV1=retention))
                expected = {active + '.1': conflict} if matched else None
                self.assertEqual(native_low_snapshot_gaps(retention).get(
                    'matchedNativeLowStagedParseConflictsV1'), expected)
                self.assertEqual(choice.get('matchedNativeLowStagedParseConflictsV1'), expected)
                self.assertEqual(choice['state'], 'review-matched-native-low-staged-parse-before-sampling'
                                 if matched else decision['state'])
                if matched:
                    self.assertEqual(choice['highFrequency'], 'keep-off')
                    self.assertNotIn('detailWindows', choice)
        for label, relevant in (
                ('between-overlayOpen-and-overlayPress', True),
                ('between-overlayPress-and-overlayClose', True),
                ('same-local-label-as-overlayClose-and-returnPress', True),
                ('unqualified-local-time', True),
                ('between-overlayClose-and-returnPress', False),
                ('between-returnPress-and-exportRequested', False)):
            with self.subTest(linked_source_blocker=label):
                group = dict(phase='deferred', operatorClockRelation=label, nativeSourceBlockersV1={
                    'no-native-game-source': dict(rows=1, firstEncountered=dict(locator={'line': 4}))})
                receipts = clock['indexedLeaseClockGroupsV1']
                receipts.append(group)
                try:
                    choice = next_isolation_evidence(report)
                    if relevant:
                        self.assertEqual(choice['state'], 'review-same-edge-low-frequency-native-source-blockers')
                        self.assertEqual(choice['linkedNativeSourceReviewV1']['groups'], [group])
                        self.assertEqual(choice['highFrequency'], 'keep-off')
                        self.assertNotIn('detailWindows', choice)
                        self.assertFalse(choice['physicalOutcomeProven'])
                    else:
                        self.assertNotIn('linkedNativeSourceReviewV1', choice)
                        self.assertEqual(choice['detailWindows'], decision['detailWindows'])
                finally:
                    receipts.pop()
        start, end, _ = self.bounds
        reconcile = 'reconcile-operator-detail-gate-before-recapture'
        for stamp, correction, reference, expected in (
                ('2026-12-08T12:20:26.000', None, 'operator', reconcile),
                ('2026-12-08T12:20:40.000', None, 'operator', decision['state']),
                ('2026-12-08T12:20:26.000', None, 'export', decision['state']),
                ('2026-12-08T12:20:19.999', None, 'operator', reconcile),
                ('2026-12-08T12:20:19.999', '2026-12-08T12:20:26.000', 'operator', reconcile),
                ('2026-12-08T12:20:19.999', start.isoformat(), 'operator', decision['state']),
                ('2026-12-08T12:20:19.999', None, 'export', decision['state'])):
            with self.subTest(gate_stamp=stamp, correction=correction, reference=reference):
                edges = [dict(line=1, timeLocal=stamp, value='on')]
                if correction is not None:
                    edges.append(dict(line=2, timeLocal=correction, value='off'))
                identity = dict(self.export, writerPid=37, exportVirtualDetail=dict(state='off'),
                    exportGateTimelineV1=dict(state='reported', processId=37, historyAtLimit=False,
                        observations=edges))
                gate = detail_gate_context(identity, start, end, note if reference == 'operator' else None)
                result = next_isolation_evidence(dict(report, detailGateContextV1=gate))
                self.assertEqual(result['state'], expected)
                if expected != decision['state']:
                    self.assertEqual(result['highFrequency'], 'keep-off')
                    self.assertEqual(result['candidateDetailWindowsV1'], decision['detailWindows'])
                    self.assertNotIn('detailWindows', result)
                    self.assertTrue(all(item['nextStep'] == expected for item in result['detailWindowPlanV1']))
                else:
                    self.assertEqual(result, decision)
        for label in ('in-window', 'unqualified-time', 'outside-window'):
            with self.subTest(unlinked_ui_request=label):
                window = dict(self.window, unlinkedUiRequestsV1=dict(rowsByRelation={label: 1}))
                result = next_isolation_evidence(dict(report, admissionWindowV1=window))
                if label == 'outside-window':
                    self.assertEqual(result, decision)
                else:
                    self.assertEqual(result['state'], 'review-unlinked-low-frequency-ui-request-before-recapture')
                    self.assertEqual(result['highFrequency'], 'keep-off')
                    self.assertEqual(result['unlinkedUiRowsByRelationV1'], {label: 1})
                    self.assertEqual(result['candidateDetailWindowsV1'], decision['detailWindows'])
                    self.assertNotIn('detailWindows', result)
        observation = cycle['operatorObservationV1']
        for responses, expected in (
                (dict(overlayYmcc='responded', overlayGame='no-response', returnGame='unknown'),
                 'collect-missing-operator-press-observations'),
                (dict(overlayYmcc='responded', overlayGame='no-response', returnGame='responded'),
                 'no-linked-disagreement-demonstrated'),
                (dict(overlayYmcc='no-response', overlayGame='no-response', returnGame='unknown'),
                 'review-low-frequency-boundary-before-adding-detail')):
            with self.subTest(responses=responses):
                updated = copy.deepcopy(note)
                updated['reportedResponses'].update(responses)
                cycle['operatorObservationV1'] = operator_observation(updated,times,self.export)
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], expected)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
                self.assertEqual(choice['unobservedResponseFieldsV1'],
                                 ['returnGame'] if responses['returnGame'] == 'unknown' else [])
                if responses['overlayYmcc'] == 'no-response':
                    self.assertEqual(choice['ymccOverlayInputReviewV1']['frontendSuccessTraceActionsInReviewedSource'],
                                     ['page-prev', 'page-next'])
                    self.assertFalse(choice['ymccOverlayInputReviewV1']['provesActionDelivery'])
                    self.assertIsNone(choice['ymccOverlayInputReviewV1']['retainedLowDropsStrictlyBetweenOpenAndCloseLabelsV1'])
                    self.assertIsNone(choice['ymccOverlayInputReviewV1']['retainedLowDropsUnorderedAgainstOverlayV1'])
                    groups = [dict(memberLane='frontend-trace.log',windowRelation='in-window',rows=1,
                                   operatorClockRelation=label) for label in ('before-overlayOpen',
                        'between-overlayOpen-and-overlayPress','same-local-label-as-overlayPress',
                        'same-local-label-as-overlayClose-and-returnPress','between-overlayClose-and-returnPress')]
                    groups += [dict(memberLane=lane,windowRelation='unqualified-time',rows=3,
                                    operatorClockRelation='unqualified-local-time')
                               for lane in ('frontend-trace.log','frontend-trace-detail.log')]
                    choice = next_isolation_evidence(dict(report, frontendDropWindowV1=dict(
                        operatorClockCompared=True, groups=groups)))
                    ui = choice['ymccOverlayInputReviewV1']
                    self.assertEqual(ui['retainedInWindowLowDropRows'],5)
                    self.assertEqual(ui['retainedLowDropsStrictlyBetweenOpenAndCloseLabelsV1'],2)
                    self.assertEqual(ui['retainedLowDropsUnorderedAgainstOverlayV1'],
                                     dict(tiedToOpenOrCloseLabel=1,unqualifiedLocalTime=3))
                    coverage = dict(indexedKeysByAction={'page-prev': {'native-only': 2},
                        'nav-right': {'native-only': 3, 'ambiguous': 4}, 'nav-up': {'frontend-only': 5}},
                        rowsBeyondKeyLimit=1,
                        residentFrontendPageNavigationPairsByActionV1={
                            'page-next': {'without-native-before-send': 1}})
                    with_actions = next_isolation_evidence(dict(report, uiActionLinkWindowV1=coverage))
                    nav = with_actions['ymccOverlayInputReviewV1']['residentPageNavigationContextV1']
                    self.assertEqual(nav['pairsByAction'], {'page-next': {'without-native-before-send': 1}})
                    self.assertTrue(nav['keyIndexLimited'])
                    self.assertFalse(nav['operatorPressJoinProven'])
                    self.assertEqual(with_actions['ymccOverlayInputReviewV1']['nextCheck'],
                                     'review-retained-page-navigation-and-reported-test-action')
                    counts = with_actions['ymccOverlayInputReviewV1']['nativeOnlyTraceCoverageV1']
                    self.assertEqual(counts['indexedNativeOnlyKeys'],
                                     dict(traceableInReviewedSource=2, notTraceableInReviewedSource=3))
                    self.assertTrue(counts['keyIndexLimited'])
                    self.assertEqual(with_actions['highFrequency'], 'keep-off')
                    self.assertEqual(with_actions['state'], expected)
                    unqualified = dict(indexedKeysByAction={'nav-right': {'undated-key-index-limited': 3}},
                                       undatedRowsBeyondKeyLimit=1)
                    without_classifiable_keys = next_isolation_evidence(dict(report, uiActionLinkWindowV1=unqualified))
                    limited = without_classifiable_keys['ymccOverlayInputReviewV1']['nativeOnlyTraceCoverageV1']
                    self.assertTrue(limited['keyIndexLimited'])
                    self.assertEqual(limited['indexedNativeOnlyKeys'],
                                     dict(traceableInReviewedSource=0, notTraceableInReviewedSource=0))
                    self.assertEqual(without_classifiable_keys['highFrequency'], 'keep-off')
                    self.assertNotIn('nativeOnlyTraceCoverageV1', ui)
                    missing_frontend = next_isolation_evidence(dict(report,
                        frontendLowParseCoverageV1={'state': 'no-root-frontend-low-member'}))
                    review = missing_frontend['ymccOverlayInputReviewV1']
                    self.assertEqual(review['lowRetentionGapV1'], 'no-root-frontend-low-member')
                    self.assertEqual(review['nextCheck'], 'verify-frontend-low-retention-before-interpreting-drop-counts')
                    self.assertEqual(missing_frontend['state'], expected)
                    self.assertEqual(missing_frontend['highFrequency'], 'keep-off')
                else:
                    self.assertNotIn('ymccOverlayInputReviewV1', choice)
        normal_note = copy.deepcopy(note)
        normal_note['reportedResponses'].update(overlayYmcc='responded', overlayGame='no-response', returnGame='responded')
        cycle['operatorObservationV1'] = operator_observation(normal_note,times,self.export)
        exact_groups = clock['indexedLeaseClockGroupsV1']
        start, end, _ = self.bounds
        for writer_pid, export_setting, observed_setting, expected_state in (
                (37, 'on', 'on', 'reconcile-operator-detail-gate-before-qualifying-ordinary-window'),
                (38, 'on', 'on', 'no-linked-disagreement-demonstrated'),
                (37, 'on', 'off', 'no-linked-disagreement-demonstrated')):
            with self.subTest(writer_pid=writer_pid, observed_setting=observed_setting):
                identity = dict(self.export, writerPid=writer_pid, exportVirtualDetail=dict(state=export_setting),
                                exportGateTimelineV1=dict(state='reported', processId=37, historyAtLimit=False,
                                    observations=[dict(line=1, timeLocal='2026-12-08T12:20:24.000',
                                                       value=observed_setting)]))
                gate = detail_gate_context(identity, start, end, normal_note)
                decision = next_isolation_evidence(dict(report, fieldIdentity=identity, detailGateContextV1=gate))
                self.assertEqual(decision['state'], expected_state)
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['physicalOutcomeProven'])
        for retained in ([], exact_groups):
            clock['indexedLeaseClockGroupsV1'] = retained
            for key, field in (('leaseStageCoverage', 'rowsOverLimit'),
                               ('returnDiagnosticCoverageV1', 'rowsWithoutByteLocator')):
                with self.subTest(coverage=key, retained=len(retained)):
                    clock[key] = {field: 1}
                    try:
                        decision = next_isolation_evidence(report)
                        self.assertEqual(decision['state'], 'resolve-low-frequency-index-despite-normal-observations')
                        self.assertEqual(decision['incompleteLowFrequencyIndexesV1'], {key: {field: 1}})
                        self.assertEqual(decision['highFrequency'], 'keep-off')
                        self.assertNotIn('unobservedLeaseReceiptPhasesV1', decision)
                    finally:
                        clock.pop(key)
        for retained, missing in (([], ['config-cycle-accepted', 'restored']),
                                  (exact_groups[:1], ['restored']), (exact_groups[1:], ['config-cycle-accepted'])):
            with self.subTest(missing=missing):
                clock['indexedLeaseClockGroupsV1'] = retained
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], 'review-missing-low-frequency-lease-receipts-despite-normal-observations')
                self.assertEqual(choice['unobservedLeaseReceiptPhasesV1'], missing)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
        for slot, relation in ((0, 'same-local-label-as-overlayPress'),
                               (1, 'between-overlayPress-and-overlayClose'),
                               (1, 'between-returnPress-and-exportRequested'), (1, 'unqualified-local-time')):
            with self.subTest(lease_clock=relation):
                late_groups = list(exact_groups)
                late_groups[slot] = dict(late_groups[slot], operatorClockRelation=relation)
                clock['indexedLeaseClockGroupsV1'] = late_groups
                choice = next_isolation_evidence(report)
                self.assertEqual(choice['state'], 'review-low-frequency-lease-timing-despite-normal-observations')
                self.assertEqual(choice['leaseReceiptClockRelationsNeedingReviewV1'], {late_groups[slot]['phase']: [relation]})
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
        clock['indexedLeaseClockGroupsV1'] = exact_groups
        choice = next_isolation_evidence(dict(report, nativeLowParseWarningsV1=[
            dict(member='native-lifecycle.log.1', archiveEntryOccurrence=0)]))
        self.assertEqual(choice['state'], 'review-native-low-parse-warnings-despite-normal-observations')
        self.assertEqual(choice['highFrequency'], 'keep-off')
        self.assertFalse(choice['physicalOutcomeProven'])
        self.assertNotIn('candidateDetailWindowsV1', choice)
        low_rotation = {'native-lifecycle.log.1': dict(rows=1, firstFileRowIndex=3)}
        detail_rotation = {'native-detail.log.1': dict(rows=1, firstFileRowIndex=4)}
        for matched, active_member, rotation, expect_gap in (
                (True, 'native-lifecycle.log', {}, True),
                (True, 'native-detail.log', low_rotation, True),
                (True, 'native-lifecycle.log', low_rotation | detail_rotation, True),
                (True, 'native-detail.log', detail_rotation, False),
                (False, 'native-lifecycle.log', low_rotation, False)):
            with self.subTest(normal_copy_matched=matched, active_member=active_member, rotation=rotation):
                boundary = dict(countsByState={'flush-failed': 1}, incompleteCopyStagesV1={'countsByStage': {'destination-write': 1}})
                choice = next_isolation_evidence(dict(report, isolationRetentionContextV1=dict(
                    snapshotOperationMatched=matched, lanes={active_member: dict(matchedSnapshotCopyBoundary=boundary)},
                    matchedNativeRotationGapsV1=rotation)))
                self.assertEqual(choice['state'], 'review-matched-native-low-retention-despite-normal-observations'
                                 if expect_gap else 'no-linked-disagreement-demonstrated')
                expect_active = matched and active_member == 'native-lifecycle.log'
                self.assertEqual(choice.get('matchedNativeExportCopyGapsV1'),
                                 {active_member: {'flush-failed': 1}} if expect_active else None)
                self.assertEqual(choice.get('matchedNativeLowIncompleteCopyV1'),
                                 boundary['incompleteCopyStagesV1'] if expect_active else None)
                self.assertEqual(choice.get('matchedNativeRotationGapsV1'),
                                 low_rotation if matched and 'native-lifecycle.log.1' in rotation else None)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertFalse(choice['physicalOutcomeProven'])
                self.assertNotIn('candidateDetailWindowsV1', choice)
        cycle['operatorObservationV1'] = observation
        retained_detail = dict(member='native-detail.log.1', archiveEntryOccurrence=0, lane='native-detail',
                               exportWriterRowsByLocalWindow={'in-window':4})
        for reported, export_gate, member, known_writer, review_existing in (
                ('on','off',retained_detail,True,True),
                ('off','off',retained_detail,True,True),
                ('unreported','on',retained_detail,True,True),
                ('on','on',retained_detail,False,False),
                ('on','on',dict(retained_detail, exportWriterRowsByLocalWindow={'before':4}),True,False),
                ('on','on',dict(retained_detail, lane='native-low'),True,False)):
            with self.subTest(operator_detail=reported, export_gate=export_gate, member=member):
                view=dict(report, detailGateContextV1=dict(operatorSetting=reported, exportTimeSetting=export_gate),
                          isolationWindowLanePresenceV1=dict(exportWriterKnown=known_writer, members=[member]))
                choice=next_isolation_evidence(view)
                self.assertEqual(choice['detailWindows'], ['overlay-input-leak','post-close-input-return'])
                self.assertEqual(choice['detailWindowPlanV1'], [
                    dict(window=target, nextStep=('review-retained-detail-first' if review_existing else
                         'consider-targeted-recapture-only-after-low-frequency-review'))
                    for target in choice['detailWindows']])
                if review_existing:
                    self.assertEqual(choice['state'],'review-already-retained-detail-before-recapture')
                    self.assertEqual(choice['highFrequency'],'keep-off')
                    self.assertEqual(choice['retainedDetailWindowContextV1']['members'][0]['inWindowRows'],4)
                    self.assertFalse(choice['retainedDetailWindowContextV1']['relevantSampleCoverageProven'])
                    self.assertEqual(choice['retainedDetailWindowContextV1']['operatorReportedSetting'],reported)
                    self.assertEqual(choice['retainedDetailWindowContextV1']['exportTimeSetting'],export_gate)
                else:
                    self.assertEqual(choice['state'],'review-receipt-and-observation-disagreement')
        for matched in (True, False):
            with self.subTest(export_copy_matched=matched):
                boundary = dict(countsByState={'flush-failed': 1, 'captured-under-writer-lock': 1})
                view = dict(report, isolationRetentionContextV1=dict(snapshotOperationMatched=matched, lanes={
                    'native-lifecycle.log': dict(matchedSnapshotCopyBoundary=boundary),
                    'native-detail.log': dict(matchedSnapshotCopyBoundary=dict(countsByState={'not-recorded': 1}))}))
                choice = next_isolation_evidence(view)
                if matched:
                    self.assertEqual(choice['state'], 'review-matched-native-export-copy-boundary-before-sampling')
                    self.assertEqual(choice['matchedNativeExportCopyGapsV1'], {'native-lifecycle.log': {'flush-failed': 1}})
                    self.assertEqual(choice['highFrequency'], 'keep-off')
                    self.assertNotIn('detailWindows', choice)
                else:
                    self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
        incomplete = dict(countsByStage={'destination-write': 1}, firstLocationByStage={
            'destination-write': dict(receipt='log-export-snapshot.json', fileRowIndex=2,
                                      entry='native-lifecycle.log')})
        for matched, member in ((True, 'native-lifecycle.log'), (False, 'native-lifecycle.log'),
                                (True, 'native-detail.log')):
            with self.subTest(snapshot_matched=matched, incomplete_copy_member=member):
                boundary = dict(countsByState={'captured-under-writer-lock': 1}, incompleteCopyStagesV1=incomplete)
                view = dict(report, isolationRetentionContextV1=dict(snapshotOperationMatched=matched, lanes={
                    member: dict(matchedSnapshotCopyBoundary=boundary)}))
                choice = next_isolation_evidence(view)
                if matched and member == 'native-lifecycle.log':
                    self.assertEqual(choice['state'], 'review-matched-native-export-copy-boundary-before-sampling')
                    self.assertEqual(choice['matchedNativeLowIncompleteCopyV1'], incomplete)
                    self.assertEqual(choice['highFrequency'], 'keep-off')
                    self.assertNotIn('detailWindows', choice)
                    self.assertFalse(choice['physicalOutcomeProven'])
                else:
                    self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                    self.assertNotIn('matchedNativeLowIncompleteCopyV1', choice)
        overlay_only = dict(retained_detail, exportWriterInWindowRowsByOperatorClockV1={
            'between-overlayOpen-and-overlayPress': 4})
        mixed_window = dict(self.window, unlinkedUiRequestsV1=dict(rowsByRelation={'in-window': 1}))
        mixed = next_isolation_evidence(dict(report, admissionWindowV1=mixed_window,
            isolationWindowLanePresenceV1=dict(exportWriterKnown=True, members=[overlay_only])))
        self.assertEqual(mixed['state'], 'review-already-retained-detail-before-recapture')
        self.assertEqual(mixed['highFrequency'], 'keep-off')
        self.assertEqual(mixed['unlinkedUiRowsByRelationV1'], {'in-window': 1})
        self.assertEqual(mixed['detailWindowPlanV1'], [
            dict(window='overlay-input-leak', nextStep='review-retained-detail-first'),
            dict(window='post-close-input-return', nextStep='review-unlinked-low-frequency-ui-request-before-recapture')])
        choice = next_isolation_evidence(dict(report,
            isolationWindowLanePresenceV1=dict(exportWriterKnown=True, members=[overlay_only]),
            nativeDetailParseWarningsV1=[dict(member='native-detail.log.2', archiveEntryOccurrence=0)]))
        self.assertEqual(choice['state'], 'review-already-retained-detail-before-recapture')
        self.assertEqual(choice['highFrequency'], 'keep-off')
        self.assertEqual(choice['detailWindowPlanV1'], [
            dict(window='overlay-input-leak', nextStep='review-retained-detail-first'),
            dict(window='post-close-input-return', nextStep='review-native-detail-parse-warnings-before-recapture')])
        conflict = dict(report, admissionWindowV1=dict(candidate=dict(surfaceSessionV1=dict(
            retainedTargetIdentityV1=dict(state='target-identity-conflict')))))
        choice=next_isolation_evidence(conflict)
        self.assertEqual(choice['state'],'review-conflicting-low-frequency-surface-target-identity')
        self.assertEqual(choice['highFrequency'],'keep-off')
        # A positive receipt and a competing exact-edge transition in the
        # same press interval do not establish which state held at the press.
        for phase,label,window in (
                ('config-returned','between-overlayOpen-and-overlayPress','overlay-input-leak'),
                ('before-return','between-overlayOpen-and-overlayPress','overlay-input-leak'),
                ('restore-wait','same-local-label-as-overlayOpen-and-overlayPress','overlay-input-leak'),
                ('restore-wait','unqualified-local-time','overlay-input-leak'),
                ('restored','same-local-label-as-overlayPress','overlay-input-leak'),
                ('handoff-config-returned','unqualified-local-time','overlay-input-leak'),
                ('before-hide','between-overlayClose-and-returnPress','post-close-input-return'),
                ('config-cycle-accepted','same-local-label-as-returnPress','post-close-input-return')):
            with self.subTest(competing_transition=(phase,label)):
                receipts = clock['indexedLeaseClockGroupsV1']
                receipts.append(dict(phase=phase,operatorClockRelation=label))
                try:
                    choice=next_isolation_evidence(report)
                    self.assertEqual(choice['highFrequency'],'keep-off')
                    self.assertEqual(choice['state'],'review-competing-low-frequency-transition')
                    self.assertIn(dict(window=window,phase=phase,clockRelation=label),choice['prePressTransitions'])
                finally:
                    receipts.pop()
        receipts = clock['indexedLeaseClockGroupsV1']
        receipts.append(dict(phase='config-returned', operatorClockRelation='between-overlayPress-and-overlayClose',
                             rollbackCausesV1={'hide-refresh-failed':dict(rows=1)}))
        try:
            choice=next_isolation_evidence(report)
            self.assertEqual(choice['state'],'review-existing-low-frequency-rollback-cause')
            self.assertEqual(choice['highFrequency'],'keep-off')
            self.assertEqual(choice['rollbackCauses'],['hide-refresh-failed'])
        finally:
            receipts.pop()
        # A normally timed return does not disqualify the earlier overlay press.
        receipts = clock['indexedLeaseClockGroupsV1']
        for phase, label in (
                ('config-returned', 'between-overlayPress-and-overlayClose'),
                ('before-return', 'between-overlayPress-and-overlayClose'),
                ('restore-wait', 'between-overlayClose-and-returnPress'),
                ('restore-wait', 'between-baselinePress-and-overlayOpen')):
            with self.subTest(non_competing_transition=(phase, label)):
                receipts.append(dict(phase=phase, operatorClockRelation=label))
                try:
                    self.assertEqual(next_isolation_evidence(report)['detailWindows'],
                                     ['overlay-input-leak', 'post-close-input-return'])
                finally:
                    receipts.pop()
        qualified_virtual = cycle['nativeVirtualOffReproductionV1']
        unresolved_virtual = 'operator-off-worker-disabled-timing-unresolved'
        for groups, receipt, state in (
                (receipts, dict(phase='restore-refresh-unverified', operatorClockRelation='unqualified-local-time'),
                 'review-existing-low-frequency-failure-receipts'),
                (receipts, dict(phase='config-returned', operatorClockRelation='between-overlayPress-and-overlayClose',
                                rollbackCausesV1={'hide-refresh-failed':dict(rows=1)}),
                 'review-existing-low-frequency-rollback-cause'),
                (clock['indexedWorkerClockGroupsV1'], dict(reason='cold-target-return-pending',
                                                          operatorClockRelation='same-local-label-as-overlayOpen'),
                 'review-same-edge-pending-return-obligations')):
            with self.subTest(unresolved_virtual_with=state):
                cycle['nativeVirtualOffReproductionV1'] = dict(state=unresolved_virtual)
                groups.append(receipt)
                try:
                    choice = next_isolation_evidence(report)
                    self.assertEqual(choice['state'], state)
                    self.assertEqual(choice['virtualIntentStateV1'], unresolved_virtual)
                    self.assertEqual(choice['highFrequency'], 'keep-off')
                    self.assertNotIn('detailWindows', choice)
                finally:
                    groups.pop()
                    cycle['nativeVirtualOffReproductionV1'] = qualified_virtual
        # Boundary ties do not prove order, but an exact-edge low-frequency
        # failure must be reviewed before recommending a new sampling run.
        for label in ('same-local-label-as-overlayOpen-and-overlayPress',
                      'same-local-label-as-overlayClose',
                      'same-local-label-as-returnPress-and-exportRequested',
                      'unqualified-local-time'):
            with self.subTest(label=label):
                receipts = clock['indexedLeaseClockGroupsV1']
                receipts.append(dict(phase='restore-refresh-unverified', operatorClockRelation=label))
                try:
                    decision=next_isolation_evidence(report)
                    self.assertEqual(decision['highFrequency'],'keep-off')
                    self.assertEqual(decision['failurePhases'],['restore-refresh-unverified'])
                    self.assertEqual(decision['failureClockRelations'],[label])
                finally:
                    receipts.pop()
        for label in ('before-baselinePress','between-returnPress-and-exportRequested'):
            with self.subTest(outside_relevant_window=label):
                receipts = clock['indexedLeaseClockGroupsV1']
                receipts.append(dict(phase='restore-refresh-unverified', operatorClockRelation=label))
                try:
                    choice = next_isolation_evidence(report)
                    self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                    if label == 'between-returnPress-and-exportRequested':
                        self.assertEqual(choice['postReturnPressLowFrequencyFaultsV1']['phases'],
                                         ['restore-refresh-unverified'])
                        self.assertEqual(choice['detailWindows'], ['overlay-input-leak', 'post-close-input-return'])
                    else:
                        self.assertNotIn('postReturnPressLowFrequencyFaultsV1', choice)
                finally:
                    receipts.pop()
        # Pending obligations on the same edge are useful for review, even
        # when timestamps tie or cannot prove ordering at a button press.
        worker_groups = clock['indexedWorkerClockGroupsV1']
        for label, review in (
                ('same-local-label-as-overlayOpen-and-overlayPress', True),
                ('same-local-label-as-overlayClose-and-returnPress', True),
                ('between-overlayClose-and-returnPress', True),
                ('unqualified-local-time', True),
                ('before-baselinePress', False),
                ('between-baselinePress-and-overlayOpen', False),
                ('between-returnPress-and-exportRequested', False)):
            for reason in ('cold-target-return-pending', 'native-visibility-return-pending'):
                with self.subTest(pending=reason, label=label):
                    worker_groups.append(dict(reason=reason, operatorClockRelation=label))
                    try:
                        decision = next_isolation_evidence(report)
                        if review:
                            self.assertEqual(decision['highFrequency'], 'keep-off')
                            self.assertEqual(decision['state'], 'review-same-edge-pending-return-obligations')
                            self.assertEqual(decision['pendingObligationClockRelationsV1'], [label])
                            self.assertIn(reason, decision['workerReasons'])
                            self.assertFalse(decision['physicalOutcomeProven'])
                        else:
                            self.assertEqual(decision['state'], 'review-receipt-and-observation-disagreement')
                    finally:
                        worker_groups.pop()
        for label, review in (
                ('between-overlayOpen-and-overlayPress', True),
                ('same-local-label-as-overlayClose-and-returnPress', True),
                ('unqualified-local-time', True),
                ('between-overlayClose-and-returnPress', False),
                ('between-baselinePress-and-overlayOpen', False)):
            with self.subTest(cold_return_gate=label):
                worker = dict(reason='native-visibility-cold-return-not-ready', operatorClockRelation=label)
                worker_groups.append(worker)
                try:
                    choice = next_isolation_evidence(report)
                    if review:
                        self.assertEqual(choice['state'], 'review-same-edge-low-frequency-cold-return-gate')
                        self.assertEqual(choice['highFrequency'], 'keep-off')
                        self.assertEqual(choice['linkedColdReturnGateReviewV1']['groups'], [worker])
                        self.assertFalse(choice['physicalOutcomeProven'])
                    else:
                        self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                finally:
                    worker_groups.pop()
        late = 'between-overlayPress-and-overlayClose'
        ties = 'same-local-label-as-overlayPress'
        def surface_group(phase, label, power='same-binding-power'):
            return dict(phase=phase, operatorClockRelation=label, observedPowerRelation=power, rows=1)

        for groups, reasons in (
                ([surface_group('presented', late)], ['only-late-presentation-retained']),
                ([surface_group('hidden', 'between-overlayOpen-and-overlayPress')], ['hide-retained-before-press']),
                ([surface_group('presented', late, 'different-binding-power')], []),
                ([surface_group('presented', late, 'unreported')], ['surface-power-unreported-near-overlay-press']),
                ([surface_group('presented', late), surface_group('presented', ties)],
                 ['presentation-or-hide-order-unresolved']),
                ([surface_group('presented', late), surface_group('presented', 'unqualified-local-time')],
                 ['presentation-or-hide-order-unresolved']),
                ([surface_group('hidden', ties)], ['presentation-or-hide-order-unresolved']),
                ([surface_group('surface-return', 'between-overlayOpen-and-overlayPress')], [])):
            with self.subTest(surface_timing=groups):
                clock['indexedSurfaceClockV1'] = dict(groups=groups)
                try:
                    choice = next_isolation_evidence(report)
                    if reasons:
                        self.assertEqual(choice['state'], 'review-low-frequency-surface-timing-at-overlay-press')
                        self.assertEqual(choice['surfaceTimingReasonsV1'], reasons)
                        self.assertEqual(choice['highFrequency'], 'keep-off')
                        self.assertFalse(choice['physicalOutcomeProven'])
                    else:
                        self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                finally:
                    clock.pop('indexedSurfaceClockV1')
        post_press = surface_group('hidden','between-returnPress-and-exportRequested')
        return_note = copy.deepcopy(normal_note)
        return_note['reportedResponses']['returnGame'] = 'no-response'
        return_cycle = dict(cycle, operatorObservationV1=operator_observation(return_note,times,self.export))
        return_report = dict(report, operatorCycleV1=return_cycle)
        for groups, reasons in (
                ([post_press], ['only-post-return-press-hide-retained']),
                ([surface_group('hidden','same-local-label-as-returnPress')], ['hide-order-unresolved']),
                ([surface_group('hidden','unqualified-local-time')], ['hide-order-unresolved']),
                ([surface_group('presented','between-overlayClose-and-returnPress')],
                 ['presentation-retained-between-close-and-return-press']),
                ([surface_group('presented','same-local-label-as-overlayClose')], ['presentation-order-unresolved']),
                ([surface_group('presented','same-local-label-as-returnPress')], ['presentation-order-unresolved']),
                ([surface_group('presented','unqualified-local-time')], ['presentation-order-unresolved']),
                ([surface_group('presented','between-returnPress-and-exportRequested')], []),
                ([surface_group('presented','between-overlayClose-and-returnPress','different-binding-power')], []),
                ([surface_group('presented','between-overlayClose-and-returnPress','unreported')],
                 ['surface-power-unreported-near-return-press']),
                ([surface_group('hidden','same-local-label-as-returnPress','unreported')],
                 ['surface-power-unreported-near-return-press']),
                ([surface_group('presented','between-returnPress-and-exportRequested','unreported')], []),
                ([dict(post_press, observedPowerRelation='different-binding-power')], []),
                ([post_press, surface_group('hidden','between-overlayClose-and-returnPress')], [])):
            with self.subTest(return_surface_timing=groups):
                clock['indexedSurfaceClockV1'] = dict(groups=groups)
                try:
                    choice = next_isolation_evidence(return_report)
                    if reasons:
                        self.assertEqual(choice['state'], 'review-low-frequency-surface-timing-at-return-press')
                        self.assertEqual(choice['surfaceTimingReasonsV1'], reasons)
                        self.assertEqual(choice['highFrequency'], 'keep-off')
                        self.assertFalse(choice['physicalOutcomeProven'])
                    else:
                        self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                finally:
                    clock.pop('indexedSurfaceClockV1')
        for phase, label, power, expected in (
                ('display-child-restore-incomplete', 'between-overlayClose-and-returnPress', 'same-binding-power', True),
                ('surface-return-exception', 'same-local-label-as-returnPress', 'same-binding-power', True),
                ('surface-return-exception', 'between-returnPress-and-exportRequested', 'same-binding-power', False),
                ('surface-return-exception', 'between-overlayClose-and-returnPress', 'different-binding-power', False)):
            with self.subTest(restore_failure=(phase, label, power)):
                group = surface_group(phase, label, power)
                clock['indexedSurfaceClockV1'] = dict(groups=[group])
                try:
                    choice = next_isolation_evidence(return_report)
                    if expected:
                        self.assertEqual(choice['state'], 'review-low-frequency-surface-restore-failure-at-return-press')
                        self.assertEqual(choice['surfaceRestoreFailureGroupsV1'], [group])
                        self.assertEqual(choice['highFrequency'], 'keep-off')
                        self.assertFalse(choice['physicalOutcomeProven'])
                    else:
                        self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                finally:
                    clock.pop('indexedSurfaceClockV1')
        for state in ('surface-index-budget-exceeded', 'surface-byte-location-unresolved',
                      'ambiguous-surface-summon', 'ambiguous-surface-session', 'surface-binding-not-retained'):
            with self.subTest(surface_index=state):
                window = dict(report['admissionWindowV1'])
                window['candidate'] = dict(window.get('candidate', {}), surfaceSessionV1=dict(state=state))
                choice = next_isolation_evidence(dict(report, admissionWindowV1=window))
                if state == 'surface-binding-not-retained':
                    self.assertEqual(choice['state'], 'review-receipt-and-observation-disagreement')
                    continue
                self.assertEqual(choice['state'], 'resolve-low-frequency-surface-index-before-sampling')
                self.assertEqual(choice['surfaceBindingState'], state)
                self.assertEqual(choice['highFrequency'], 'keep-off')
                self.assertEqual(choice['candidateDetailWindowsV1'], ['overlay-input-leak', 'post-close-input-return'])
                self.assertNotIn('detailWindows', choice)
        for field in ('rowsOverLimit','rowsWithoutByteLocator'):
            with self.subTest(incomplete_return_diagnostics=field):
                clock['returnDiagnosticCoverageV1']={field:1}
                try:
                    decision=next_isolation_evidence(report)
                    self.assertEqual(decision['highFrequency'],'keep-off')
                    self.assertEqual(decision['state'],'resolve-return-diagnostic-index-before-sampling')
                finally:
                    clock.pop('returnDiagnosticCoverageV1')
        for stage_coverage, held in (({'rowsOverLimit': 1}, True), ({'rowsWithoutByteLocator': 1}, True),
                                     ({'rowsOverLimit': 0, 'rowsWithoutByteLocator': 0}, False)):
            with self.subTest(stage_coverage=stage_coverage):
                clock['leaseStageCoverage'] = stage_coverage
                try:
                    decision = next_isolation_evidence(report)
                    if held:
                        self.assertEqual(decision['state'], 'resolve-low-frequency-lease-stage-index-before-sampling')
                        self.assertEqual(decision['leaseStageCoverage'], stage_coverage)
                        self.assertEqual(decision['highFrequency'], 'keep-off')
                        self.assertNotIn('detailWindows', decision)
                    else:
                        self.assertEqual(decision['detailWindows'], ['overlay-input-leak','post-close-input-return'])
                finally:
                    clock.pop('leaseStageCoverage')
        self.assertEqual(next_isolation_evidence(dict(report,archiveReadCoverageComplete=False))['highFrequency'],'keep-off')
        cycle['nativeVirtualOffReproductionV1']['state']='operator-off-but-worker-reported-enabled'
        self.assertEqual(next_isolation_evidence(report)['state'],'resolve-native-virtual-intent-before-sampling')
        cycle['nativeVirtualOffReproductionV1']['state']='operator-off-and-worker-observed-disabled'
        clock['indexedLeaseClockGroupsV1'].append(dict(phase='restore-refresh-unverified',
                                                       operatorClockRelation='between-overlayClose-and-returnPress'))
        self.assertEqual(next_isolation_evidence(report)['failurePhases'],['restore-refresh-unverified'])
        clock['indexedWorkerClockGroupsV1'].append(dict(reason='cold-target-return-pending',
                                                        operatorClockRelation='between-overlayOpen-and-overlayPress'))
        self.assertEqual(next_isolation_evidence(report)['state'],'review-same-edge-pending-return-obligations')

    def test_prepress_return_and_cold_gate_witnesses_from_zip_bytes(self):
        from check_log_field_inputs import NATIVE_BUILD_MARKER, RUNNING_NATIVE_SCOPE
        from native_foreground_admission_evidence_selftest import OPERATION, WRITER, anchor, line, overlay, worker

        folder = self.path.parent
        marker = NATIVE_BUILD_MARKER + 'd' * 64
        native = '\0'.join((marker, 'native-foreground-admission', 'overlay-edge', 'worker-decision', '')).encode()
        digest = lambda data: hashlib.sha256(data).hexdigest()
        package = folder / 'YeManCC.zip'
        with zipfile.ZipFile(package, 'w') as z:
            z.writestr('YeManCC/YeManCC.exe', native)
        (folder / 'DELIVERY-VERIFIED.json').write_text(json.dumps(dict(nativeBuildId='d' * 64,
            nativeSha256=digest(native), zipSha256=digest(package.read_bytes()))), encoding='utf-8')
        archive = folder / 'SYNTHETIC-RETURN-NEVER-FIELD.zip'
        source = Path(__file__).resolve().parents[1] / 'native' / 'main.cpp'
        running = dict(OPERATION, schemaVersion=1, markerKnown=True, compiledMarker=marker,
                       evidenceScope=RUNNING_NATIVE_SCOPE)
        t = '2026-12-08T12:20:'
        receipt = dict(WRITER, event='native-foreground-isolation', edge=23, producerPowerGeneration=3,
                       powerGeneration=4, foregroundStaticScopesV1=1, foregroundProofLimitsV1=1)
        entered = dict(receipt, phase='config-cycle-accepted', time=t+'25.000')
        begin = dict(receipt, phase='before-return', reason='native-input-before-visibility-return', time=t+'25.500')
        wait = dict(receipt, phase='restore-wait', reason='same-cycle-helper-still-live', time=t+'26.000')
        cold = worker(time=t+'25.750', reason='native-visibility-cold-return-not-ready', coldTargetReturnPending=False)
        base = [anchor(time=t+'23.400'), overlay(time=t+'23.401'),
                worker(time=t+'24.000', reason='initial-predicate-passed', coldTargetReturnPending=False), entered]
        foreign = [dict(begin, edge=24), dict(wait, producerPowerGeneration=4),
                   dict(wait, writerProcessCreation100ns='10'), dict(cold, edge=24),
                   dict(cold, isolationPower=4), dict(cold, writerProcessCreation100ns='10')]
        for candidate, expected_label in ((begin, 'between-overlayOpen-and-overlayPress'),
                (wait, 'same-local-label-as-overlayPress'), (dict(wait, time=t+'28.000'), None),
                (cold, 'between-overlayOpen-and-overlayPress'), (dict(cold, time=t+'30.000'), None), (None, None)):
            with self.subTest(candidate=candidate):
                prefix = b''.join(map(line, [*base, *foreign]))
                data = prefix + (line(candidate) if candidate else b'')
                with zipfile.ZipFile(archive, 'w') as z:
                    z.writestr('YeManCC-export-manifest.txt', f'processId=37\nnativeSha256={digest(native)}\n'
                               f'exportOperation={json.dumps(OPERATION)}\nexportedAtLocal={t}42\n')
                    z.writestr('log-export-availability.json', json.dumps(dict(exportOperation=OPERATION,
                               runningNativeBuild=running)))
                    z.writestr('native-lifecycle.log', data)
                note = dict(self.note, fieldZipSha256=digest(archive.read_bytes()))
                self.path.write_text(json.dumps(note), encoding='utf-8')
                report = check_field(folder, archive, source, t+'20+08:00', t+'42+08:00', operator_cycle=self.path)
                decision = report['nextEvidenceDecisionV1']
                self.assertFalse(decision['physicalOutcomeProven'])
                if expected_label is None:
                    self.assertEqual(decision['state'], 'review-receipt-and-observation-disagreement')
                    self.assertNotIn('prePressTransitionWitnessesV1', decision)
                    self.assertNotIn('linkedColdReturnGateReviewV1', decision)
                    continue
                self.assertEqual(decision['highFrequency'], 'keep-off')
                if candidate is cold:
                    self.assertEqual(decision['state'], 'review-same-edge-low-frequency-cold-return-gate')
                    witness, = decision['linkedColdReturnGateReviewV1']['groups']
                    self.assertEqual(witness['reason'], cold['reason'])
                else:
                    self.assertEqual(decision['state'], 'review-competing-low-frequency-transition')
                    witness, = decision['prePressTransitionWitnessesV1']
                    self.assertEqual(witness['phase'], candidate['phase'])
                self.assertEqual((witness['operatorClockRelation'], witness['rows']), (expected_label, 1))
                example, = witness['examples']
                locator = example['locator']
                self.assertEqual((locator['byteOffset'], locator['byteLength'], locator['rawLineSha256']),
                                 (len(prefix), len(line(candidate)), digest(line(candidate))))

        restored = dict(receipt, phase='restored', time=t+'32.000')
        data = b''.join(map(line, [*base, restored]))
        note = copy.deepcopy(self.note)
        note['responses'].update(overlayYmcc='responded', overlayGame='no-response')
        from convert_win5_operator_note_selftest import FULL
        partial_note = folder / 'partial-note.txt'
        partial_note.write_text(FULL.replace('12:20:23   YMCC', '         YMCC'), encoding='utf-8')
        for member, matched in (('native-lifecycle.log.1', True), ('native-detail.log.1', True),
                                ('native-lifecycle.log.1', False), ('native-lifecycle.log', True)):
            with self.subTest(missing_rotation=member, snapshot_operation_matched=matched):
                rotation = dict(entry=member, status='rotated-log-disappeared-before-snapshot',
                    listIndex=1, win32Error=2, originalBytesRetained=False,
                    copyObservation=dict(schema=1, scope='original-shared-copy-calls-only', stage='source-open',
                        sourceSizeKnown=False, sourceBytesAtOpen=None, successfulReadBytes=0, successfulWriteBytes=0,
                        readCalls=0, writeCalls=0, destinationCreated=False, copyComplete=False,
                        sourceStabilityProven=False, durableWriteProven=False, resourceReturnProven=False))
                active = member == 'native-lifecycle.log'
                copy_row = dict(entry=member, bytes=len(data), copyObservation=dict(schema=1,
                    scope='original-shared-copy-calls-only', stage='copied', sourceSizeKnown=True,
                    sourceBytesAtOpen=len(data), successfulReadBytes=len(data), successfulWriteBytes=len(data),
                    readCalls=1, writeCalls=1, destinationCreated=True, copyComplete=True,
                    sourceStabilityProven=False, durableWriteProven=False, resourceReturnProven=False,
                    nativeLifecycleWriterBoundary='flush-failed')) if active else rotation
                operation = OPERATION if matched else dict(OPERATION, ordinal='2',
                    id=f"{OPERATION['writerPid']}-{OPERATION['startedTickMs']}-2")
                snapshot = dict(archiveAttemptContext=dict(schema=1,
                    scope='ordinary-export-staging-attempt;diagnostic-only', attempt=1, maxAttempts=2,
                    exportOperation=operation), files=[copy_row])
                with zipfile.ZipFile(archive, 'w') as z:
                    z.writestr('YeManCC-export-manifest.txt', f'processId=37\nnativeSha256={digest(native)}\n'
                               f'exportOperation={json.dumps(OPERATION)}\nexportedAtLocal={t}42\n')
                    z.writestr('log-export-availability.json', json.dumps(dict(exportOperation=OPERATION,
                               runningNativeBuild=running)))
                    z.writestr('native-lifecycle.log', data)
                    z.writestr('log-export-snapshot.json', json.dumps(snapshot))
                self.path.write_text(json.dumps(dict(note, fieldZipSha256=digest(archive.read_bytes()))), encoding='utf-8')
                report = check_field(folder, archive, source, t+'20+08:00', t+'42+08:00', operator_cycle=self.path)
                context = report['isolationRetentionContextV1']
                decision = report['nextEvidenceDecisionV1']
                self.assertEqual(context['snapshotOperationMatched'], matched)
                gap = {member: dict(rows=1, firstFileRowIndex=0)}
                self.assertEqual(context.get('matchedNativeRotationGapsV1'), gap if matched and not active else None)
                low_rotation_gap = matched and member == 'native-lifecycle.log.1'
                self.assertEqual(decision['state'], 'review-matched-native-low-retention-despite-normal-observations'
                                 if active or low_rotation_gap else 'no-linked-disagreement-demonstrated')
                self.assertEqual(decision.get('matchedNativeRotationGapsV1'), gap if low_rotation_gap else None)
                self.assertEqual(decision.get('matchedNativeExportCopyGapsV1'), {member: {'flush-failed': 1}} if active else None)
                self.assertEqual(decision['highFrequency'], 'keep-off')
                self.assertFalse(decision['physicalOutcomeProven'])
                unwindowed = check_field(folder, archive, source, None, None, operator_note=partial_note)
                self.assertNotIn('admissionWindowV1', unwindowed)
                self.assertEqual(unwindowed['operatorNoteWithoutWindowV1']['state'], 'retained-without-window')
                archive_view = unwindowed['isolationArchiveWithoutOperatorWindowV1']
                self.assertFalse(archive_view['overlayJoinProven'])
                overview = archive_view['win5RetainedOverlayEdgesV1']
                self.assertEqual(overview, report['win5RetainedOverlayEdgesV1'])
                self.assertFalse(overview['operatorWindowApplied'] or overview['physicalOutcomeProven'])
                example, = overview['examples']
                self.assertIn('surfaceSessionV1', example)
                self.assertEqual(example['leaseObservations'][-1]['phase'], 'restored')
                self.assertEqual(archive_view['state'], 'retained-native-low-snapshot-gap-reported'
                                 if active or low_rotation_gap else 'reviewed-retained-archive-context')
                expected_gaps = {key: decision[key] for key in ('matchedNativeRotationGapsV1',
                    'matchedNativeExportCopyGapsV1') if key in decision}
                self.assertEqual(archive_view.get('matchedNativeLowSnapshotGapsV1'), expected_gaps or None)
                next_step = unwindowed['nextEvidenceDecisionV1']
                self.assertEqual(next_step['state'], 'review-matched-native-low-snapshot-before-window-attribution'
                                 if expected_gaps else 'collect-or-verify-device-local-action-window')
                self.assertEqual(next_step['highFrequency'], 'keep-off')
                self.assertFalse(next_step['physicalOutcomeProven'])

    def test_duplicate_untrusted_json_is_rejected(self):
        self.path.write_text('{"schemaVersion":1,"schemaVersion":1}', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            load_operator_cycle(self.path, *self.bounds)


    def test_nested_and_nonfinite_operator_note_does_not_qualify(self):
        valid = json.dumps(self.note)[:-1]
        for payload, error in (('[' * 130 + '0' + ']' * 130, 'depth budget'),
                               ('1e1000', 'non-finite'), ('NaN', 'non-standard')):
            with self.subTest(error=error):
                self.path.write_text(valid + ',"ignored":' + payload + '}', encoding='utf-8')
                with self.assertRaisesRegex(ValueError, error):
                    load_operator_cycle(self.path, *self.bounds)

    def test_unbound_operator_note_withholds_the_foreign_cycle_payload(self):
        note = copy.deepcopy(self.note)
        note['times']['overlayClose'] = None
        unjoined = dict(rawLabel='12:20', reason='minute-precision-only')
        note['conversionV1'] = dict(unjoinedClockLabels={'发出关闭动作时间': unjoined})
        note['otherObservationV1'] = dict(state='retained', text='Only for the selected original ZIP')
        self.path.write_text(json.dumps(note), encoding='utf-8')
        delivery = self.path.parent
        (delivery / 'DELIVERY-VERIFIED.json').write_text(json.dumps(dict(nativeBuildId='d' * 64)), encoding='utf-8')

        def qualify_package(_zip, _receipt, *, native_markers):
            native_markers.update(dict.fromkeys(native_markers, True))
            return 'e' * 64, 'f' * 64

        for identity in (dict(zipSha256='b' * 64), dict(state='archive-changed-during-identity', zipSha256=None)):
            with self.subTest(identity=identity), patch('check_win5_isolation_field.package_identity', qualify_package), patch(
                    'check_win5_isolation_field.log_identity', return_value=identity):
                report = check_field(delivery, delivery / 'export.zip', delivery / 'main.cpp',
                                     '2026-12-08T12:20:20+08:00', '2026-12-08T12:20:40+08:00', operator_cycle=self.path)
            sidecar = report['operatorCycleV1']
            self.assertEqual(sidecar['state'], 'field-zip-sha-mismatch')
            self.assertTrue({'game', 'displayMode', 'reportedTimes', 'reportedResponses', 'reportedSettings'}.isdisjoint(sidecar))
            self.assertNotIn('reportedUnjoinedClockLabelsV1', sidecar)
            self.assertNotIn('reportedOtherObservationV1', sidecar)
            self.assertEqual(report['nextEvidenceDecisionV1']['highFrequency'], 'keep-off')
        # Keep actual reported context from the right archive, without claiming that
        # its executing build qualified or its symptoms were independently verified.
        with patch('check_win5_isolation_field.package_identity', qualify_package), patch(
                'check_win5_isolation_field.log_identity', return_value=dict(zipSha256='a' * 64)):
            bound = check_field(delivery, delivery / 'export.zip', delivery / 'main.cpp',
                                '2026-12-08T12:20:20+08:00', '2026-12-08T12:20:40+08:00', operator_cycle=self.path)
        self.assertEqual(bound['operatorCycleV1']['state'], 'field-build-unqualified')
        self.assertEqual(bound['operatorCycleV1']['reportedResponses'], self.note['responses'])
        self.assertEqual(bound['operatorCycleV1']['reportedUnjoinedClockLabelsV1'], {'overlayClose': unjoined})
        self.assertIsNone(bound['operatorCycleV1']['reportedTimes']['overlayClose'])

if __name__ == '__main__':
    unittest.main()
